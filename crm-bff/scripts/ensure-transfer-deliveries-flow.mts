/**
 * Live Setup: retire Delivery / Delivery Item, move Source onto Work order item,
 * receive specimens by scanning Work order item, and keep Transfer Completed →
 * External Flow generate_transfer_deliveries.
 *
 * Idempotent. Run after:
 *   npm run registry:seed-activepieces-flows -- --only=generate_transfer_deliveries
 *
 * Usage (from repo root):
 *   npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./crm-bff/scripts/ensure-transfer-deliveries-flow.mts
 */
import { randomUUID } from 'node:crypto'
import { query, pool } from '../src/db/pool.js'
import { deleteRegistryEntity } from '../src/schema/entityRegistry.js'
import {
  createRegistryField,
  listRegistryFields,
} from '../src/schema/fieldRegistry.js'
import {
  loadEntityAutomations,
  saveEntityAutomations,
  type EntityRecordAutomation,
} from '../src/schema/recordAutomations.js'

const TRANSFER_ENTITY = 'transfer'
const WORK_ORDER_ITEM_ENTITY = 'work_order_item'
const LOCATION_ENTITY = 'location'
const SOURCE_FIELD = 'source'
const AUTOMATION_ID = 'generate_transfer_deliveries'
const FLOW_KEY = 'generate_transfer_deliveries'
const WOI_FULL_LAYOUT_ID = '2bd49bec-7d9a-4579-ae5d-714c34cb2417'
const WOI_RELATED_LAYOUT_ID = '7f5420d8-6514-4513-9df9-4917f3b9a35f'
const NAV_APP_ID = '0d4fb5f0-24ed-4b3b-917d-e8ad20d48d92'
const RECEIVE_VIEW_ID = 'a91c7e20-4b5d-4f18-8e3a-2c9d0b7f6145'
const RECEIVE_VIEW_NAME = 'Receive specimen'
const ADMIN_ROLE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

type Json = Record<string, unknown>

function asObject(value: unknown): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Json
}

function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`
}

async function tableExists(table: string): Promise<boolean> {
  const rows = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM information_schema.tables
        WHERE table_schema = 'crm_schema'
          AND table_name = $1
     ) AS exists`,
    [table],
  )
  return rows[0]?.exists === true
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

async function testStatusId(code: string): Promise<string> {
  const rows = await query<{ record_id: string }>(
    `SELECT record_id::text
       FROM crm_schema.test_status
      WHERE COALESCE(is_deleted, false) = false
        AND lower(code) = lower($1)
      LIMIT 1`,
    [code],
  )
  const id = rows[0]?.record_id?.trim()
  if (!id) throw new Error(`Test status code "${code}" was not found`)
  return id
}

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

async function ensureSourceLookup(): Promise<void> {
  const fields = await listRegistryFields(WORK_ORDER_ITEM_ENTITY)
  const existing = fields.find((field) => field.apiName === SOURCE_FIELD)
  if (existing) {
    console.log(`Field ${WORK_ORDER_ITEM_ENTITY}.${SOURCE_FIELD} already exists`)
    return
  }
  await createRegistryField(
    WORK_ORDER_ITEM_ENTITY,
    {
      apiName: SOURCE_FIELD,
      label: 'Source',
      type: 'UUID',
      interface: 'select-dropdown-m2o',
      required: false,
      readonly: false,
      isIndexed: true,
      relationKind: 'M2O',
      relatedEntity: LOCATION_ENTITY,
    },
    { applyDdl: true },
  )
  console.log(
    `Created Lookup ${WORK_ORDER_ITEM_ENTITY}.${SOURCE_FIELD} → ${LOCATION_ENTITY}`,
  )
}

async function backfillFromDelivery(): Promise<void> {
  if (!(await tableExists('delivery'))) {
    console.log('delivery table already gone; skip backfill')
    return
  }
  if (!(await columnExists(WORK_ORDER_ITEM_ENTITY, SOURCE_FIELD))) {
    throw new Error('work_order_item.source column is missing')
  }

  const sourced = await query<{ record_id: string }>(
    `UPDATE crm_schema.work_order_item w
        SET source = d.source,
            data = COALESCE(w.data, '{}'::jsonb) || jsonb_build_object('source', d.source),
            updated_at = NOW()
       FROM crm_schema.delivery d
      WHERE d.item = w.record_id
        AND COALESCE(d.is_deleted, false) = false
        AND d.source IS NOT NULL
        AND w.source IS DISTINCT FROM d.source
      RETURNING w.record_id`,
  )
  console.log(`Backfilled source on ${sourced.length} Work order item row(s)`)

  const deliveredId = await testStatusId('Delivered')
  const received = await query<{ record_id: string }>(
    `UPDATE crm_schema.work_order_item w
        SET test_status_id = $1,
            data = COALESCE(w.data, '{}'::jsonb) || jsonb_build_object('test_status_id', $1::text),
            updated_at = NOW()
       FROM crm_schema.delivery d
      WHERE d.item = w.record_id
        AND COALESCE(d.is_deleted, false) = false
        AND d.is_delivered IS TRUE
        AND w.test_status_id IS DISTINCT FROM $1
      RETURNING w.record_id`,
    [deliveredId],
  )
  console.log(
    `Marked ${received.length} received Work order item row(s) Delivered`,
  )
}

async function ensureSourceOnFullLayout(): Promise<void> {
  const rows = await query<{ id: string; payload: unknown }>(
    `SELECT id::text AS id, payload
       FROM public.layout_settings
      WHERE id = $1::uuid`,
    [WOI_FULL_LAYOUT_ID],
  )
  const row = rows[0]
  if (!row) {
    throw new Error(`Work Order Item full layout ${WOI_FULL_LAYOUT_ID} not found`)
  }

  const root = asObject(row.payload)
  const sections = Array.isArray(root.sections) ? [...root.sections] : []
  if (!sections.length) {
    throw new Error('Work Order Item full layout has no sections')
  }
  const first = asObject(sections[0])
  const groups = Array.isArray(first.groups) ? [...first.groups] : []
  if (!groups.length) {
    throw new Error('Work Order Item full layout has no groups')
  }
  const group = asObject(groups[0])
  const fields = Array.isArray(group.fields) ? [...group.fields] : []
  const names = fields.map((field) => String(asObject(field).field ?? ''))
  if (names.includes(SOURCE_FIELD)) {
    console.log('Work Order Item full layout already shows Source')
    return
  }

  const sourceField: Json = {
    id: newId('fld'),
    span: 6,
    field: SOURCE_FIELD,
    label: 'Source',
    component: 'AutoComplete',
    relatedCollection: LOCATION_ENTITY,
  }
  const destinationIndex = names.indexOf('destination')
  if (destinationIndex >= 0) fields.splice(destinationIndex, 0, sourceField)
  else fields.push(sourceField)

  groups[0] = { ...group, fields }
  sections[0] = { ...first, groups }
  await query(
    `UPDATE public.layout_settings
        SET payload = $2::jsonb, updated_at = NOW()
      WHERE id = $1::uuid`,
    [row.id, JSON.stringify({ ...root, sections })],
  )
  console.log(`Updated Work Order Item full layout ${row.id} with Source`)
}

async function removeDeliveryRelatedList(): Promise<void> {
  const rows = await query<{ id: string; payload: unknown }>(
    `SELECT id::text AS id, payload
       FROM public.layout_settings
      WHERE id = $1::uuid`,
    [WOI_RELATED_LAYOUT_ID],
  )
  const row = rows[0]
  if (!row) {
    console.log('Work Order Item related layout not found; skip Delivery related list')
    return
  }

  const root = asObject(row.payload)
  const sections = Array.isArray(root.sections) ? [...root.sections] : []
  let changed = false
  const nextSections = sections.map((section) => {
    const sectionObj = asObject(section)
    const groups = Array.isArray(sectionObj.groups) ? sectionObj.groups : []
    const nextGroups = groups.map((group) => {
      const groupObj = asObject(group)
      const fields = Array.isArray(groupObj.fields) ? groupObj.fields : []
      const nextFields = fields.filter((field) => {
        const item = asObject(field)
        const related = String(item.relatedCollection ?? '')
        const api = String(item.field ?? '')
        const drop =
          related === 'delivery'
          || related === 'delivery_item'
          || api === 'delivery_item'
          || api === 'delivery'
        if (drop) changed = true
        return !drop
      })
      return { ...groupObj, fields: nextFields }
    })
    return { ...sectionObj, groups: nextGroups }
  })

  if (!changed) {
    console.log('Work Order Item related layout already has no Delivery list')
    return
  }

  await query(
    `UPDATE public.layout_settings
        SET payload = $2::jsonb, updated_at = NOW()
      WHERE id = $1::uuid`,
    [row.id, JSON.stringify({ ...root, sections: nextSections })],
  )
  console.log(`Removed Delivery related list from layout ${row.id}`)
}

function receiveViewPayload(transferredId: string): Json {
  return {
    name: RECEIVE_VIEW_NAME,
    logic: 'and',
    sort: { field: 'specimen_id', order: 1 },
    groupBy: null,
    recordLinkField: 'specimen_id',
    columns: [
      {
        field: 'specimen_id',
        header: 'Specimen Id',
        enabled: true,
        component: 'InputText',
      },
      {
        field: SOURCE_FIELD,
        header: 'Source',
        enabled: true,
        component: 'AutoComplete',
        relatedCollection: LOCATION_ENTITY,
      },
      {
        field: 'location_id',
        header: 'Location',
        enabled: true,
        component: 'AutoComplete',
        relatedCollection: LOCATION_ENTITY,
      },
      {
        field: 'test_id',
        header: 'Test',
        enabled: true,
        component: 'AutoComplete',
        relatedCollection: 'test',
      },
      {
        field: 'specimen',
        header: 'Specimen',
        enabled: true,
        component: 'AutoComplete',
        relatedCollection: 'specimen',
      },
      {
        field: 'work_order_id.patient',
        header: 'Patient',
        enabled: true,
        component: 'AutoComplete',
        relatedCollection: 'patient',
      },
      {
        field: 'test_status_id',
        header: 'Test Status',
        enabled: true,
        component: 'AutoComplete',
        relatedCollection: 'test_status',
      },
    ],
    conditions: [
      {
        id: 'flt_receive_status',
        type: 'uuid',
        field: 'test_status_id',
        value: transferredId,
        operator: '_eq',
        fieldWidth: 3,
      },
      {
        id: 'flt_receive_location',
        type: 'uuid',
        field: 'location_id',
        value: '$CURRENT_LOCATION',
        operator: '_eq',
        fieldWidth: 3,
      },
    ],
    __meta: {
      name: RECEIVE_VIEW_NAME,
      role: null,
      status: 'published',
      settingId: RECEIVE_VIEW_ID,
    },
  }
}

async function ensureReceiveListView(): Promise<void> {
  const transferredId = await testStatusId('Transferred')
  const payload = receiveViewPayload(transferredId)
  const existing = await query<{ id: string }>(
    `SELECT id::text AS id
       FROM public.layout_settings
      WHERE id = $1::uuid
      LIMIT 1`,
    [RECEIVE_VIEW_ID],
  )
  if (existing[0]) {
    await query(
      `UPDATE public.layout_settings
          SET entity_api_name = $2,
              group_key = 'list',
              sub_group = 'table',
              role_id = NULL,
              payload = $3::jsonb,
              updated_at = NOW()
        WHERE id = $1::uuid`,
      [RECEIVE_VIEW_ID, WORK_ORDER_ITEM_ENTITY, JSON.stringify(payload)],
    )
    console.log(`Updated list view ${RECEIVE_VIEW_NAME} (${RECEIVE_VIEW_ID})`)
    return
  }

  await query(
    `INSERT INTO public.layout_settings (
       id, entity_api_name, group_key, sub_group, role_id, payload
     ) VALUES (
       $1::uuid, $2, 'list', 'table', NULL, $3::jsonb
     )`,
    [RECEIVE_VIEW_ID, WORK_ORDER_ITEM_ENTITY, JSON.stringify(payload)],
  )
  console.log(`Created list view ${RECEIVE_VIEW_NAME} (${RECEIVE_VIEW_ID})`)
}

async function ensureBarcodeScan(): Promise<void> {
  const deliveredId = await testStatusId('Delivered')
  const barcodeScan = {
    enabled: true,
    field: 'specimen_id',
    matchMode: 'filter',
    setFields: { test_status_id: deliveredId },
  }
  const rows = await query<{ id: string; payload: unknown; role_id: string | null }>(
    `SELECT id::text AS id, payload, role_id
       FROM public.layout_settings
      WHERE entity_api_name = $1
        AND group_key = 'list'
        AND sub_group = 'table_meta'`,
    [WORK_ORDER_ITEM_ENTITY],
  )
  if (!rows.length) {
    throw new Error('work_order_item list table_meta not found')
  }
  for (const row of rows) {
    const payload = asObject(row.payload)
    const next = { ...payload, barcodeScan }
    await query(
      `UPDATE public.layout_settings
          SET payload = $2::jsonb, updated_at = NOW()
        WHERE id = $1::uuid`,
      [row.id, JSON.stringify(next)],
    )
    console.log(
      `Enabled barcode scan on work_order_item table_meta ${row.id} (role=${row.role_id ?? 'default'})`,
    )
  }
}

function retargetReceiveNav(node: unknown): { next: unknown; changed: boolean } {
  if (!node || typeof node !== 'object') return { next: node, changed: false }
  if (Array.isArray(node)) {
    let changed = false
    const next = node.map((item) => {
      const result = retargetReceiveNav(item)
      if (result.changed) changed = true
      return result.next
    })
    return { next, changed }
  }
  const row = asObject(node)
  let changed = false
  const next: Json = { ...row }
  const label = String(row.label ?? '').trim().toLowerCase()
  const target = asObject(row.target)
  if (
    row.type === 'link'
    && (label === 'receive specimen' || String(target.collection ?? '') === 'delivery')
  ) {
    next.target = {
      kind: 'object',
      collection: WORK_ORDER_ITEM_ENTITY,
      viewId: RECEIVE_VIEW_ID,
    }
    next.label = 'Receive specimen'
    changed = true
  }
  if (Array.isArray(row.children)) {
    const children = retargetReceiveNav(row.children)
    next.children = children.next
    if (children.changed) changed = true
  }
  if (Array.isArray(row.items)) {
    const items = retargetReceiveNav(row.items)
    next.items = items.next
    if (items.changed) changed = true
  }
  return { next, changed }
}

async function retargetReceiveNavApp(): Promise<void> {
  const rows = await query<{ id: string; payload: unknown }>(
    `SELECT id::text AS id, payload
       FROM public.layout_settings
      WHERE id = $1::uuid`,
    [NAV_APP_ID],
  )
  const row = rows[0]
  if (!row) throw new Error(`Navigation app ${NAV_APP_ID} not found`)
  const result = retargetReceiveNav(row.payload)
  if (!result.changed) {
    const payloadText = JSON.stringify(row.payload)
    if (
      payloadText.includes(RECEIVE_VIEW_ID)
      && !payloadText.includes('"collection":"delivery"')
    ) {
      console.log('Navigation already points Receive specimen at Work order item')
      return
    }
  }
  await query(
    `UPDATE public.layout_settings
        SET payload = $2::jsonb, updated_at = NOW()
      WHERE id = $1::uuid`,
    [row.id, JSON.stringify(result.next)],
  )
  console.log('Retargeted Receive specimen navigation to Work order item')
}

async function ensureTransferAutomation(): Promise<void> {
  const current = await loadEntityAutomations(TRANSFER_ENTITY)
  const nextRule: EntityRecordAutomation = {
    id: AUTOMATION_ID,
    name: 'Mark items Transferred',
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

async function entityIsLive(apiName: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id
       FROM public.entities
      WHERE api_name = $1 AND deleted_at IS NULL
      LIMIT 1`,
    [apiName],
  )
  return Boolean(rows[0])
}

async function deleteDeliveryObjects(): Promise<void> {
  if (await entityIsLive('delivery_item')) {
    await deleteRegistryEntity('delivery_item', { dropPhysical: true })
    console.log('Deleted object delivery_item')
  } else {
    console.log('delivery_item already deleted')
  }
  if (await entityIsLive('delivery')) {
    await deleteRegistryEntity('delivery', { dropPhysical: true })
    console.log('Deleted object delivery')
  } else {
    console.log('delivery already deleted')
  }

  const removed = await query<{ id: string }>(
    `DELETE FROM public.layout_settings
      WHERE entity_api_name IN ('delivery', 'delivery_item')
      RETURNING id::text AS id`,
  )
  console.log(`Removed ${removed.length} leftover Delivery layout_settings row(s)`)
}

async function verify(): Promise<void> {
  const sourceField = await query<{ api_name: string; label: string }>(
    `SELECT f.api_name, f.label
       FROM public.fields f
       JOIN public.entities e ON e.id = f.entity_id
      WHERE e.api_name = $1
        AND e.deleted_at IS NULL
        AND f.api_name = $2
      LIMIT 1`,
    [WORK_ORDER_ITEM_ENTITY, SOURCE_FIELD],
  )
  if (!sourceField[0]) throw new Error('work_order_item.source is missing')

  const liveDelivery = await query<{ api_name: string }>(
    `SELECT api_name
       FROM public.entities
      WHERE api_name IN ('delivery', 'delivery_item')
        AND deleted_at IS NULL`,
  )
  if (liveDelivery.length) {
    throw new Error(
      `Delivery objects still live: ${liveDelivery.map((row) => row.api_name).join(', ')}`,
    )
  }

  const items = await query(
    `SELECT name, source::text, location_id::text, test_status_id::text
       FROM crm_schema.work_order_item
      WHERE name IN ('0049', '0050', '0051')
      ORDER BY name`,
  )
  console.log('VERIFY_SOURCE_FIELD', JSON.stringify(sourceField[0]))
  console.log('VERIFY_ITEMS', JSON.stringify(items, null, 2))
  console.log('VERIFY_ADMIN_ROLE', ADMIN_ROLE_ID)
}

await assertFlowKey()
await ensureSourceLookup()
await backfillFromDelivery()
await ensureSourceOnFullLayout()
await removeDeliveryRelatedList()
await ensureReceiveListView()
await ensureBarcodeScan()
await retargetReceiveNavApp()
await ensureTransferAutomation()
await deleteDeliveryObjects()
await verify()

const automations = await loadEntityAutomations(TRANSFER_ENTITY)
console.log('VERIFY_TRANSFER', JSON.stringify(automations, null, 2))

await pool.end()
