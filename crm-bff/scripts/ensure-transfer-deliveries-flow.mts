/**
 * Live Setup: restore Delivery Location (Destination), then Transfer
 * On create/update → Call external flow generate_transfer_deliveries.
 *
 * Idempotent. Run after:
 *   npm run registry:seed-activepieces-flows -- --only=generate_transfer_deliveries
 *
 * Usage (from repo root):
 *   npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./crm-bff/scripts/ensure-transfer-deliveries-flow.mts
 */
import { query, pool } from '../src/db/pool.js'
import { syncEntityLocationFieldForShareFlag } from '../src/schema/entityRegistry.js'
import {
  loadEntityAutomations,
  saveEntityAutomations,
  type EntityRecordAutomation,
} from '../src/schema/recordAutomations.js'

const TRANSFER_ENTITY = 'transfer'
const DELIVERY_ENTITY = 'delivery'
const AUTOMATION_ID = 'generate_transfer_deliveries'
const FLOW_KEY = 'generate_transfer_deliveries'

async function assertFlowKey(): Promise<void> {
  const rows = await query<{ key: string; enabled: boolean }>(
    `SELECT key, enabled
     FROM public.app_flow_triggers
     WHERE key = $1
     LIMIT 1`,
    [FLOW_KEY],
  )
  if (!rows[0]) {
    throw new Error(
      `External Flow "${FLOW_KEY}" is missing. Seed Activepieces first: npm run registry:seed-activepieces-flows -- --only=${FLOW_KEY}`,
    )
  }
  console.log(
    `External Flow ${FLOW_KEY} exists (enabled=${rows[0].enabled === true})`,
  )
}

async function ensureDeliveryDestinationField(): Promise<void> {
  const rows = await query<{ backend_config: unknown }>(
    `SELECT backend_config
       FROM public.entities
      WHERE api_name = $1 AND deleted_at IS NULL
      LIMIT 1`,
    [DELIVERY_ENTITY],
  )
  if (!rows[0]) throw new Error(`Entity not found: ${DELIVERY_ENTITY}`)
  const config =
    rows[0].backend_config &&
    typeof rows[0].backend_config === 'object' &&
    !Array.isArray(rows[0].backend_config)
      ? (rows[0].backend_config as Record<string, unknown>)
      : {}
  const shareAcrossLocations = config.shareAcrossLocations === true
  await syncEntityLocationFieldForShareFlag(DELIVERY_ENTITY, shareAcrossLocations)
  await query(
    `UPDATE public.fields f
        SET label = 'Destination',
            readonly = false,
            updated_at = now()
       FROM public.entities e
      WHERE f.entity_id = e.id
        AND e.api_name = $1
        AND e.deleted_at IS NULL
        AND f.api_name = 'location_id'`,
    [DELIVERY_ENTITY],
  )
  const verify = await query<{ label: string; readonly: boolean }>(
    `SELECT f.label, f.readonly
       FROM public.fields f
       JOIN public.entities e ON e.id = f.entity_id
      WHERE e.api_name = $1
        AND e.deleted_at IS NULL
        AND f.api_name = 'location_id'
      LIMIT 1`,
    [DELIVERY_ENTITY],
  )
  if (!verify[0]) {
    throw new Error('delivery.location_id was not restored')
  }
  console.log(
    `delivery.location_id ready (label=${verify[0].label}, readonly=${verify[0].readonly === true})`,
  )
}

async function ensureTransferAutomation(): Promise<void> {
  const current = await loadEntityAutomations(TRANSFER_ENTITY)
  const nextRule: EntityRecordAutomation = {
    id: AUTOMATION_ID,
    name: 'Generate Deliveries',
    enabled: true,
    sort: 10,
    triggers: ['create', 'update'],
    logic: 'and',
    conditions: [{ field: 'status', operator: '_eq', value: 'completed' }],
    requireChanged: ['status'],
    setFields: {},
    actions: [{ type: 'trigger_flow', flowKey: FLOW_KEY }],
  }
  const without = current.filter((rule) => rule.id !== AUTOMATION_ID)
  await saveEntityAutomations(TRANSFER_ENTITY, [...without, nextRule])
  console.log(`Saved automation ${AUTOMATION_ID} on ${TRANSFER_ENTITY}`)
}

await ensureDeliveryDestinationField()
await assertFlowKey()
await ensureTransferAutomation()

const verify = await loadEntityAutomations(TRANSFER_ENTITY)
console.log('VERIFY_TRANSFER', JSON.stringify(verify, null, 2))

await pool.end()
