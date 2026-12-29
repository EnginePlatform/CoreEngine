/**
 * Live Setup: Work order item On update, Worklist empty →
 * clear Allocation, set Test Status Rescheduled, Call external flow
 * clear_param_worklist (null related param.worklist).
 *
 * Idempotent. Run after:
 *   npm run registry:seed-activepieces-flows -- --only=clear_param_worklist
 *
 * Usage (from repo root):
 *   npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./crm-bff/scripts/ensure-clear-param-worklist.mts
 */
import { query, pool } from '../src/db/pool.js'
import {
  loadEntityAutomations,
  saveEntityAutomations,
  type EntityRecordAutomation,
} from '../src/schema/recordAutomations.js'

const WORK_ORDER_ITEM_ENTITY = 'work_order_item'
const AUTOMATION_ID = 'clear_param_worklist'
const FLOW_KEY = 'clear_param_worklist'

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

async function rescheduledStatusId(): Promise<string> {
  const rows = await query<{ record_id: string }>(
    `SELECT record_id::text
       FROM crm_schema.test_status
      WHERE COALESCE(is_deleted,false)=false
        AND lower(code) = 'rescheduled'
      LIMIT 1`,
  )
  const id = rows[0]?.record_id?.trim()
  if (!id) throw new Error('Test status code "Rescheduled" was not found')
  return id
}

async function ensureWorkOrderItemAutomation(): Promise<void> {
  const current = await loadEntityAutomations(WORK_ORDER_ITEM_ENTITY)
  const nextRule: EntityRecordAutomation = {
    id: AUTOMATION_ID,
    name: 'Clear param Worklist',
    enabled: true,
    sort: 20,
    triggers: ['update'],
    logic: 'and',
    conditions: [{ field: 'worklist', operator: '_null' }],
    requireChanged: ['worklist'],
    setFields: {
      allocation: '$NULL',
      test_status_id: await rescheduledStatusId(),
    },
    actions: [{ type: 'trigger_flow', flowKey: FLOW_KEY }],
  }
  const without = current.filter(
    (rule) => rule.id !== AUTOMATION_ID && rule.name !== 'clear worklist',
  )
  await saveEntityAutomations(WORK_ORDER_ITEM_ENTITY, [...without, nextRule])
  console.log(`Saved automation ${AUTOMATION_ID} on ${WORK_ORDER_ITEM_ENTITY}`)
}

async function backfillClearedParamWorklist(): Promise<void> {
  const updated = await query<{ record_id: string }>(
    `UPDATE crm_schema.work_order_item_param p
        SET worklist = NULL,
            data = COALESCE(p.data, '{}'::jsonb) || jsonb_build_object('worklist', NULL),
            updated_at = NOW()
       FROM crm_schema.work_order_item woi
      WHERE woi.record_id = p.item
        AND COALESCE(p.is_deleted, false) = false
        AND COALESCE(woi.is_deleted, false) = false
        AND woi.worklist IS NULL
        AND p.worklist IS NOT NULL
      RETURNING p.record_id`,
  )
  console.log(`Cleared worklist on ${updated.length} stale param row(s)`)
}

await assertFlowKey()
await ensureWorkOrderItemAutomation()
await backfillClearedParamWorklist()

const verify = await loadEntityAutomations(WORK_ORDER_ITEM_ENTITY)
console.log('VERIFY_WOI', JSON.stringify(verify, null, 2))

await pool.end()
