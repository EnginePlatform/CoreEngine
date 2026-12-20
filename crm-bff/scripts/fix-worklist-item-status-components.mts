/**
 * After status became a picklist, some layouts still use AutoComplete (M2O UI).
 * Switch those Status widgets to Select.
 */
import { query } from '../src/db/pool.js'

function fixStatusComponent(node: unknown): { next: unknown; changed: boolean } {
  if (!node || typeof node !== 'object') return { next: node, changed: false }
  if (Array.isArray(node)) {
    let changed = false
    const next = node.map((item) => {
      const result = fixStatusComponent(item)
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
      key === 'component' &&
      obj.field === 'status' &&
      String(value) === 'AutoComplete'
    ) {
      next[key] = 'Select'
      changed = true
      continue
    }
    const child = fixStatusComponent(value)
    changed = changed || child.changed
    next[key] = child.next
  }
  return { next, changed }
}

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
     AND payload::text ILIKE '%status%'`,
)

let updates = 0
for (const row of layouts) {
  const fixed = fixStatusComponent(row.payload)
  if (!fixed.changed) continue
  await query(
    `UPDATE public.layout_settings
     SET payload = $2::jsonb, updated_at = now()
     WHERE id = $1::uuid`,
    [row.id, JSON.stringify(fixed.next)],
  )
  updates += 1
  console.log('updated', row.entity_api_name, row.group_key, row.sub_group)
}
console.log('updates', updates)
process.exit(0)
