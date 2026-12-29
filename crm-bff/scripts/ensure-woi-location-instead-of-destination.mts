/**
 * Live Setup: retire Work order item Destination and keep Location as the
 * current / receiving site. Transfer.destination stays on Transfer.
 *
 * Idempotent:
 * - copies destination → location_id when Location is empty
 * - removes Destination from Work order item layouts and saved views
 * - deletes the registry field and physical column
 *
 * Related workflows already write location_id:
 * - generate_transfer_deliveries sets Location from Transfer Destination
 * - generate_worklist / generate_worklist_items match Work order item Location
 *
 * Usage (from repo root):
 *   npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./crm-bff/scripts/ensure-woi-location-instead-of-destination.mts
 */
import { query, pool } from '../src/db/pool.js'
import {
  deleteRegistryField,
  listRegistryFields,
} from '../src/schema/fieldRegistry.js'

const WORK_ORDER_ITEM_ENTITY = 'work_order_item'
const DESTINATION_FIELD = 'destination'
const LOCATION_FIELD = 'location_id'
const DROP_FIELDS = new Set([
  DESTINATION_FIELD,
  `${WORK_ORDER_ITEM_ENTITY}.${DESTINATION_FIELD}`,
])

type Json = Record<string, unknown>

function asObject(value: unknown): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Json
}

async function columnExists(table: string, column: string): Promise<boolean> {
  const rows = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM information_schema.columns
        WHERE table_schema = 'crm_schema'
          AND table_name = $1
          AND column_name = $2
     ) AS exists`,
    [table, column],
  )
  return rows[0]?.exists === true
}

async function backfillLocationFromDestination(): Promise<void> {
  if (!(await columnExists(WORK_ORDER_ITEM_ENTITY, DESTINATION_FIELD))) {
    console.log('work_order_item.destination column already gone; skip backfill')
    return
  }
  const updated = await query<{ record_id: string }>(
    `UPDATE crm_schema.work_order_item
        SET location_id = destination,
            data = COALESCE(data, '{}'::jsonb)
              || jsonb_build_object('location_id', destination::text),
            updated_at = NOW()
      WHERE destination IS NOT NULL
        AND location_id IS NULL
      RETURNING record_id::text`,
  )
  console.log(
    `Copied Destination onto Location for ${updated.length} Work order item row(s)`,
  )

  const stripped = await query<{ record_id: string }>(
    `UPDATE crm_schema.work_order_item
        SET data = data - 'destination',
            updated_at = NOW()
      WHERE data ? 'destination'
      RETURNING record_id::text`,
  )
  console.log(
    `Removed destination from ${stripped.length} Work order item data payload(s)`,
  )
}

function relatedContext(node: Json, fallback: string): string {
  const related = String(
    node.relatedCollection ?? node.related_collection ?? node.collection ?? '',
  ).trim()
  return related || fallback
}

function isDroppedField(field: string, entity: string, related: string): boolean {
  if (field === `${WORK_ORDER_ITEM_ENTITY}.${DESTINATION_FIELD}`) return true
  if (field !== DESTINATION_FIELD) return false
  return entity === WORK_ORDER_ITEM_ENTITY || related === WORK_ORDER_ITEM_ENTITY
}

function scrubDestination(
  node: unknown,
  entity: string,
  related: string,
): { next: unknown; changed: boolean } {
  if (!node || typeof node !== 'object') return { next: node, changed: false }

  if (Array.isArray(node)) {
    let changed = false
    const next: unknown[] = []
    for (const item of node) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const row = item as Json
        const field = String(row.field ?? '').trim()
        const itemRelated = relatedContext(row, related)
        if (field && isDroppedField(field, entity, itemRelated)) {
          changed = true
          continue
        }
      }
      const result = scrubDestination(item, entity, related)
      if (result.changed) changed = true
      next.push(result.next)
    }
    return { next, changed }
  }

  const row = node as Json
  const nextRelated = relatedContext(row, related)
  let changed = false
  const next: Json = {}
  for (const [key, value] of Object.entries(row)) {
    if (
      (key === 'field' || key === 'sortField' || key === 'recordLinkField')
      && typeof value === 'string'
      && isDroppedField(value, entity, nextRelated)
    ) {
      next[key] = LOCATION_FIELD
      changed = true
      continue
    }
    if (key === 'sort' && value && typeof value === 'object' && !Array.isArray(value)) {
      const sort = asObject(value)
      const sortField = String(sort.field ?? '').trim()
      if (sortField && isDroppedField(sortField, entity, nextRelated)) {
        next[key] = { ...sort, field: LOCATION_FIELD }
        changed = true
        continue
      }
    }
    const child = scrubDestination(value, entity, nextRelated)
    if (child.changed) changed = true
    next[key] = child.next
  }
  return { next, changed }
}

async function scrubLayouts(): Promise<void> {
  const rows = await query<{
    id: string
    entity_api_name: string
    group_key: string
    sub_group: string | null
    payload: unknown
  }>(
    `SELECT id::text AS id, entity_api_name, group_key, sub_group, payload
       FROM public.layout_settings
      WHERE payload::text ILIKE '%destination%'`,
  )

  let updated = 0
  for (const row of rows) {
    const result = scrubDestination(
      row.payload,
      row.entity_api_name,
      row.entity_api_name,
    )
    if (!result.changed) continue
    await query(
      `UPDATE public.layout_settings
          SET payload = $2::jsonb, updated_at = NOW()
        WHERE id = $1::uuid`,
      [row.id, JSON.stringify(result.next)],
    )
    updated += 1
    console.log(
      `Removed Destination from layout ${row.entity_api_name} ${row.group_key}/${row.sub_group ?? ''} (${row.id})`,
    )
  }
  if (!updated) console.log('Layouts already have no Work order item Destination')
}

async function scrubUserSettings(): Promise<void> {
  const rows = await query<{ id: string; collection: string; value: unknown }>(
    `SELECT id::text AS id, collection, value
       FROM public.user_settings
      WHERE value::text ILIKE '%destination%'`,
  )
  let updated = 0
  for (const row of rows) {
    const result = scrubDestination(row.value, row.collection, row.collection)
    if (!result.changed) continue
    await query(
      `UPDATE public.user_settings
          SET value = $2::jsonb, updated_at = NOW()
        WHERE id = $1::uuid`,
      [row.id, JSON.stringify(result.next)],
    )
    updated += 1
  }
  console.log(`Updated ${updated} user setting row(s)`)
}

async function deleteDestinationField(): Promise<void> {
  const fields = await listRegistryFields(WORK_ORDER_ITEM_ENTITY)
  const existing = fields.find((field) => field.apiName === DESTINATION_FIELD)
  if (!existing && !(await columnExists(WORK_ORDER_ITEM_ENTITY, DESTINATION_FIELD))) {
    console.log('Field work_order_item.destination already deleted')
    return
  }
  await deleteRegistryField(WORK_ORDER_ITEM_ENTITY, DESTINATION_FIELD, {
    applyDdl: true,
    dropPhysical: true,
  })
  console.log('Deleted field work_order_item.destination')
}

async function verify(): Promise<void> {
  const leftoverField = await query<{ api_name: string }>(
    `SELECT f.api_name
       FROM public.fields f
       JOIN public.entities e ON e.id = f.entity_id
      WHERE e.api_name = $1
        AND e.deleted_at IS NULL
        AND f.api_name = $2
      LIMIT 1`,
    [WORK_ORDER_ITEM_ENTITY, DESTINATION_FIELD],
  )
  if (leftoverField[0]) {
    throw new Error('work_order_item.destination is still registered')
  }
  if (await columnExists(WORK_ORDER_ITEM_ENTITY, DESTINATION_FIELD)) {
    throw new Error('work_order_item.destination column is still present')
  }

  const locationField = await query<{ api_name: string }>(
    `SELECT f.api_name
       FROM public.fields f
       JOIN public.entities e ON e.id = f.entity_id
      WHERE e.api_name = $1
        AND e.deleted_at IS NULL
        AND f.api_name = $2
      LIMIT 1`,
    [WORK_ORDER_ITEM_ENTITY, LOCATION_FIELD],
  )
  if (!locationField[0]) throw new Error('work_order_item.location_id is missing')

  const leftoverLayouts = await query<{ id: string; entity_api_name: string }>(
    `SELECT id::text AS id, entity_api_name
       FROM public.layout_settings
      WHERE entity_api_name = $1
        AND (
          payload::text LIKE '%"field": "destination"%'
          OR payload::text LIKE '%"field":"destination"%'
        )`,
    [WORK_ORDER_ITEM_ENTITY],
  )
  if (leftoverLayouts.length) {
    throw new Error(
      `Work order item layouts still show Destination: ${leftoverLayouts
        .map((row) => row.id)
        .join(', ')}`,
    )
  }

  const transferDestination = await query<{ api_name: string }>(
    `SELECT f.api_name
       FROM public.fields f
       JOIN public.entities e ON e.id = f.entity_id
      WHERE e.api_name = 'transfer'
        AND e.deleted_at IS NULL
        AND f.api_name = 'destination'
      LIMIT 1`,
  )
  if (!transferDestination[0]) {
    throw new Error('transfer.destination must stay; only Work order item Destination is retired')
  }

  console.log('VERIFY_LOCATION_FIELD', LOCATION_FIELD)
  console.log('VERIFY_TRANSFER_DESTINATION_KEPT', true)
}

await backfillLocationFromDestination()
await scrubLayouts()
await scrubUserSettings()
await deleteDestinationField()
await verify()

await pool.end()
