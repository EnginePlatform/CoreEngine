/**
 * Live Setup: Worklist On create → Call external flow generate_worklist_items.
 *
 * Idempotent. Run after:
 *   npm run registry:seed-activepieces-flows -- --only=generate_worklist_items
 *
 * Usage (from repo root):
 *   npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./crm-bff/scripts/ensure-worklist-generate-flow.mts
 */
import { query, pool } from '../src/db/pool.js'
import {
  loadEntityAutomations,
  saveEntityAutomations,
  type EntityRecordAutomation,
} from '../src/schema/recordAutomations.js'

const WORKLIST_ENTITY = 'worklist'
const WORK_ORDER_ITEM_ENTITY = 'work_order_item'
const AUTOMATION_ID = 'generate_worklist_items'
const WOI_STATUS_AUTOMATION_ID = 'default_test_status_processing'
const FLOW_KEY = 'generate_worklist_items'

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

async function processingStatusId(): Promise<string> {
  const rows = await query<{ record_id: string }>(
    `SELECT record_id::text
       FROM crm_schema.test_status
      WHERE COALESCE(is_deleted,false)=false
        AND lower(code) = 'processing'
      LIMIT 1`,
  )
  const id = rows[0]?.record_id?.trim()
  if (!id) throw new Error('Test status code "Processing" was not found')
  return id
}

async function ensureWorkOrderItemCreateStatus(): Promise<void> {
  const current = await loadEntityAutomations(WORK_ORDER_ITEM_ENTITY)
  const nextRule: EntityRecordAutomation = {
    id: WOI_STATUS_AUTOMATION_ID,
    name: 'Default Test Status to Processing',
    enabled: true,
    sort: 5,
    triggers: ['create'],
    logic: 'and',
    conditions: [{ field: 'test_status_id', operator: '_null' }],
    requireChanged: [],
    setFields: { test_status_id: await processingStatusId() },
    actions: [],
  }
  const without = current.filter((rule) => rule.id !== WOI_STATUS_AUTOMATION_ID)
  await saveEntityAutomations(WORK_ORDER_ITEM_ENTITY, [...without, nextRule])
  console.log(`Saved automation ${WOI_STATUS_AUTOMATION_ID} on ${WORK_ORDER_ITEM_ENTITY}`)
}

async function ensureWorklistAutomation(): Promise<void> {
  const current = await loadEntityAutomations(WORKLIST_ENTITY)
  const nextRule: EntityRecordAutomation = {
    id: AUTOMATION_ID,
    name: 'Generate Worklist items',
    enabled: true,
    sort: 10,
    triggers: ['create'],
    logic: 'and',
    conditions: [{ field: 'equipment_set', operator: '_nnull' }],
    requireChanged: [],
    setFields: {},
    actions: [{ type: 'trigger_flow', flowKey: FLOW_KEY }],
  }
  const without = current.filter((rule) => rule.id !== AUTOMATION_ID)
  await saveEntityAutomations(WORKLIST_ENTITY, [...without, nextRule])
  console.log(`Saved automation ${AUTOMATION_ID} on ${WORKLIST_ENTITY}`)
}

await assertFlowKey()
await ensureWorklistAutomation()
await ensureWorkOrderItemCreateStatus()

const verify = await loadEntityAutomations(WORKLIST_ENTITY)
console.log('VERIFY_WORKLIST', JSON.stringify(verify, null, 2))
const verifyWoi = await loadEntityAutomations(WORK_ORDER_ITEM_ENTITY)
console.log('VERIFY_WOI', JSON.stringify(verifyWoi, null, 2))

await pool.end()
