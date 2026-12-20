/**
 * Repair worklist_item.status after delete+recreate / envelope mismatch:
 * 1) Re-run DDL sync so the status column exists
 * 2) Map legacy envelope values (published/archived) → picklist default
 * 3) Strip stale relatedCollection=test_status from layouts that still treat
 *    status as M2O after it became a picklist
 *
 * Usage (from crm-bff): npx tsx scripts/fix-worklist-item-status-ddl.mts
 */
import { query } from '../src/db/pool.js'
import {
  applyDdlActions,
  planEntityDdlSync,
  quoteStatusDefaultLiteral,
} from '../src/schema/ddlSync.js'

const ENTITY = 'worklist_item'

function scrubStatusRelatedCollection(node: unknown): {
  next: unknown
  changed: boolean
} {
  if (!node || typeof node !== 'object') return { next: node, changed: false }
  if (Array.isArray(node)) {
    let changed = false
    const next = node.map((item) => {
      const result = scrubStatusRelatedCollection(item)
      changed = changed || result.changed
      return result.next
    })
    return { next, changed }
  }

  const obj = node as Record<string, unknown>
  let changed = false
  const next: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(obj)) {
    if (
      key === 'relatedCollection' &&
      obj.field === 'status' &&
      String(value || '').trim() === 'test_status'
    ) {
      changed = true
      continue
    }
    const child = scrubStatusRelatedCollection(value)
    changed = changed || child.changed
    next[key] = child.next
  }
  return { next, changed }
}

const field = await query<{ options: Record<string, unknown> | null }>(
  `SELECT f.options
   FROM public.fields f
   JOIN public.entities e ON e.id = f.entity_id AND e.deleted_at IS NULL
   WHERE e.api_name = $1 AND f.api_name = 'status'
   LIMIT 1`,
  [ENTITY],
)

const options = field[0]?.options ?? {}
const defaultValue = quoteStatusDefaultLiteral(
  typeof options.default === 'string' ? options.default : 'draft',
)
console.log('picklist default', defaultValue)

const planned = await planEntityDdlSync(ENTITY, {
  includeFk: true,
  includeBackfill: false,
})
const statusActions = planned.filter(
  (a) => a.fieldApiName === 'status' || /status/i.test(a.message),
)
console.log(
  'planned status-related actions',
  statusActions.map((a) => a.message),
)
if (planned.length) {
  console.log('applyDdl', await applyDdlActions(planned))
}

const rewritten = await query<{ id: string; status: string }>(
  `UPDATE crm_schema.worklist_item
   SET status = $1
   WHERE lower(COALESCE(status, '')) IN ('published', 'archived', '')
   RETURNING record_id::text AS id, status`,
  [defaultValue],
)
console.log('rewritten rows', rewritten)

await query(
  `ALTER TABLE crm_schema.worklist_item
   ALTER COLUMN status SET DEFAULT '${defaultValue}'`,
)

const layouts = await query<{
  id: string
  entity_api_name: string
  group_key: string
  sub_group: string | null
  payload: unknown
}>(
  `SELECT id::text, entity_api_name, group_key, sub_group, payload
   FROM public.layout_settings
   WHERE entity_api_name IN ('worklist', 'worklist_item')
     AND payload::text ILIKE '%test_status%'`,
)

let layoutUpdates = 0
for (const row of layouts) {
  const scrubbed = scrubStatusRelatedCollection(row.payload)
  if (!scrubbed.changed) continue
  await query(
    `UPDATE public.layout_settings
     SET payload = $2::jsonb, updated_at = now()
     WHERE id = $1::uuid`,
    [row.id, JSON.stringify(scrubbed.next)],
  )
  layoutUpdates += 1
  console.log(
    'scrubbed layout',
    row.entity_api_name,
    row.group_key,
    row.sub_group,
  )
}
console.log('layout updates', layoutUpdates)

const cols = await query(
  `SELECT column_name, data_type, column_default
   FROM information_schema.columns
   WHERE table_schema = 'crm_schema'
     AND table_name = 'worklist_item'
     AND column_name = 'status'`,
)
console.log('status column', cols)

process.exit(0)
