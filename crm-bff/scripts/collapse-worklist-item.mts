/**
 * Live lab Setup: collapse worklist_item into work_order_item.
 * A work order item belongs to at most one worklist.
 *
 * Idempotent:
 * - creates work_order_item.worklist + allocation
 * - backfills from the latest live worklist_item
 * - keeps one work_order_item_param per item + parameter
 * - retargets layouts, lists, and the Worklist report
 * - drops worklist_item
 *
 * Usage (from repo root):
 *   npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./crm-bff/scripts/collapse-worklist-item.mts
 */
import { randomUUID } from 'node:crypto'
import { query, pool } from '../src/db/pool.js'
import { deleteRegistryEntity } from '../src/schema/entityRegistry.js'
import {
  createRegistryField,
  deleteRegistryField,
  listRegistryFields,
} from '../src/schema/fieldRegistry.js'
import {
  loadEntityAutomations,
  saveEntityAutomations,
  type EntityRecordAutomation,
} from '../src/schema/recordAutomations.js'
import {
  applyUniqueIndexActions,
  planUniqueIndexActions,
  saveEntityUniqueGroups,
} from '../src/schema/uniqueGroups.js'

const WORK_ORDER_ITEM = 'work_order_item'
const PARAM_ENTITY = 'work_order_item_param'
const WORKLIST_ENTITY = 'worklist'
const WORKLIST_ITEM = 'worklist_item'
const WORKLIST_FIELD = 'worklist'
const ALLOCATION_FIELD = 'allocation'
const STAMP_AUTOMATION_ID = 'stamp_worklist_from_item'
const WORKLIST_RELATED_LAYOUT_ID = '8a36e18f-a37c-4f16-ba2b-f71cb68adf1c'
const WOI_FULL_LAYOUT_ID = '2bd49bec-7d9a-4579-ae5d-714c34cb2417'
const WOI_RELATED_LAYOUT_ID = '7f5420d8-6514-4513-9df9-4917f3b9a35f'
const PARAM_FULL_LAYOUT_ID = '2968e4df-fbea-49b4-be58-02e228bce370'
const PARAM_LIST_LAYOUT_ID = '9320f8be-7c10-4f67-908b-d1805bfca39c'
const WORKLIST_REPORT_ID = 'c45fa9d2-457b-4e68-b868-31ace3d922a1'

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
       SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'crm_schema' AND table_name = $1
     ) AS exists`,
    [table],
  )
  return rows[0]?.exists === true
}

async function columnExists(table: string, column: string): Promise<boolean> {
  const rows = await query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'crm_schema'
          AND table_name = $1
          AND column_name = $2
     ) AS exists`,
    [table, column],
  )
  return rows[0]?.exists === true
}

async function entityExists(apiName: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id
       FROM public.entities
      WHERE api_name = $1 AND deleted_at IS NULL
      LIMIT 1`,
    [apiName],
  )
  return Boolean(rows[0])
}

async function ensureWorkOrderItemFields(): Promise<void> {
  const fields = await listRegistryFields(WORK_ORDER_ITEM)
  if (!fields.some((field) => field.apiName === WORKLIST_FIELD)) {
    await createRegistryField(
      WORK_ORDER_ITEM,
      {
        apiName: WORKLIST_FIELD,
        label: 'Worklist',
        type: 'UUID',
        interface: 'select-dropdown-m2o',
        required: false,
        readonly: false,
        isIndexed: true,
        relationKind: 'M2O',
        relatedEntity: WORKLIST_ENTITY,
      },
      { applyDdl: true },
    )
    console.log('Created Lookup work_order_item.worklist → worklist')
  } else {
    console.log('Field work_order_item.worklist already exists')
  }

  if (!fields.some((field) => field.apiName === ALLOCATION_FIELD)) {
    await createRegistryField(
      WORK_ORDER_ITEM,
      {
        apiName: ALLOCATION_FIELD,
        label: 'Allocation',
        type: 'STRING',
        interface: 'input',
        required: false,
        readonly: false,
        isIndexed: false,
        options: { length: 20, maxLength: 20 },
      },
      { applyDdl: true },
    )
    console.log('Created work_order_item.allocation')
  } else {
    console.log('Field work_order_item.allocation already exists')
  }
}

async function backfillWorkOrderItems(): Promise<void> {
  if (!(await tableExists(WORKLIST_ITEM))) {
    console.log('worklist_item table already gone; skip assignment backfill')
    return
  }
  if (!(await columnExists(WORK_ORDER_ITEM, WORKLIST_FIELD))) {
    throw new Error('work_order_item.worklist column is missing')
  }

  const updated = await query<{ record_id: string }>(
    `UPDATE crm_schema.work_order_item woi
        SET worklist = src.worklist_id,
            allocation = src.allocation,
            data = COALESCE(woi.data, '{}'::jsonb)
              || jsonb_build_object(
                   'worklist', src.worklist_id,
                   'allocation', src.allocation
                 ),
            updated_at = NOW()
       FROM (
         SELECT DISTINCT ON (item)
                item,
                worklist_id,
                allocation
           FROM crm_schema.worklist_item
          WHERE COALESCE(is_deleted, false) = false
            AND item IS NOT NULL
            AND worklist_id IS NOT NULL
          ORDER BY item, created_at DESC NULLS LAST, record_id DESC
       ) src
      WHERE woi.record_id = src.item
        AND (
          woi.worklist IS DISTINCT FROM src.worklist_id
          OR woi.allocation IS DISTINCT FROM src.allocation
        )
      RETURNING woi.record_id`,
  )
  console.log(`Backfilled worklist/allocation on ${updated.length} work order item(s)`)
}

async function collapseDuplicateParams(): Promise<void> {
  const ranked = await query<{ record_id: string; keep: boolean }>(
    `WITH ranked AS (
       SELECT p.record_id,
              ROW_NUMBER() OVER (
                PARTITION BY p.item, p.parameter
                ORDER BY
                  CASE
                    WHEN woi.worklist IS NOT NULL AND p.worklist = woi.worklist THEN 0
                    ELSE 1
                  END,
                  CASE WHEN NULLIF(BTRIM(COALESCE(p.result, '')), '') IS NOT NULL THEN 0 ELSE 1 END,
                  p.created_at DESC NULLS LAST,
                  p.record_id DESC
              ) AS rn
         FROM crm_schema.work_order_item_param p
         LEFT JOIN crm_schema.work_order_item woi ON woi.record_id = p.item
        WHERE COALESCE(p.is_deleted, false) = false
          AND p.item IS NOT NULL
          AND p.parameter IS NOT NULL
     )
     SELECT record_id, (rn = 1) AS keep
       FROM ranked`,
  )
  const dropIds = ranked.filter((row) => !row.keep).map((row) => row.record_id)
  if (!dropIds.length) {
    console.log('No duplicate work_order_item_param rows to collapse')
    return
  }
  const dropped = await query<{ record_id: string }>(
    `UPDATE crm_schema.work_order_item_param
        SET is_deleted = true,
            data = COALESCE(data, '{}'::jsonb) || jsonb_build_object('is_deleted', true),
            updated_at = NOW()
      WHERE record_id = ANY($1::text[])
      RETURNING record_id`,
    [dropIds],
  )
  console.log(`Soft-deleted ${dropped.length} duplicate param row(s)`)
}

async function stampParamWorklistFromItem(): Promise<void> {
  const updated = await query<{ record_id: string }>(
    `UPDATE crm_schema.work_order_item_param p
        SET worklist = woi.worklist,
            data = COALESCE(p.data, '{}'::jsonb) || jsonb_build_object('worklist', woi.worklist),
            updated_at = NOW()
       FROM crm_schema.work_order_item woi
      WHERE woi.record_id = p.item
        AND COALESCE(p.is_deleted, false) = false
        AND woi.worklist IS NOT NULL
        AND p.worklist IS DISTINCT FROM woi.worklist
      RETURNING p.record_id`,
  )
  console.log(`Stamped worklist on ${updated.length} param row(s)`)
}

async function ensureParamUniqueGroup(): Promise<void> {
  await saveEntityUniqueGroups(PARAM_ENTITY, [
    { name: 'item_parameter', fields: ['item', 'parameter'] },
  ])
  const actions = await planUniqueIndexActions(PARAM_ENTITY)
  if (actions.length) await applyUniqueIndexActions(actions)
  console.log('Param unique group is item + parameter')
}

async function ensureStampAutomation(): Promise<void> {
  const current = await loadEntityAutomations(PARAM_ENTITY)
  const nextRule: EntityRecordAutomation = {
    id: STAMP_AUTOMATION_ID,
    name: 'Stamp Worklist from Item',
    enabled: true,
    sort: 10,
    triggers: ['create', 'update'],
    logic: 'and',
    conditions: [{ field: 'item', operator: '_nnull' }],
    requireChanged: [],
    setFields: { worklist: '{{item.worklist}}' },
    actions: [],
  }
  const without = current.filter((rule) => rule.id !== STAMP_AUTOMATION_ID)
  await saveEntityAutomations(PARAM_ENTITY, [...without, nextRule])
  console.log(`Saved automation ${STAMP_AUTOMATION_ID} on ${PARAM_ENTITY}`)
}

function relatedListColumns(): Json[] {
  return [
    { field: 'name', header: 'Name', enabled: true, component: 'InputText' },
    {
      field: 'allocation',
      header: 'Allocation',
      enabled: true,
      component: 'InputText',
      inlineEditable: true,
    },
    {
      field: 'test_id',
      header: 'Test',
      enabled: true,
      component: 'AutoComplete',
      relatedCollection: 'test',
    },
    {
      field: 'specimen_id',
      header: 'Specimen Id',
      enabled: true,
      component: 'InputText',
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
      field: 'work_order_id.account',
      header: 'Account',
      enabled: true,
      component: 'AutoComplete',
      relatedCollection: 'account',
    },
    {
      field: 'urgently',
      header: 'Urgently',
      enabled: true,
      component: 'Checkbox',
    },
    {
      field: 'test_status_id',
      header: 'Test Status',
      enabled: true,
      component: 'AutoComplete',
      relatedCollection: 'test_status',
    },
  ]
}

function worklistItemsRelatedList(): Json {
  return {
    id: newId('fld'),
    span: 12,
    field: 'work_order_item_worklist',
    label: 'Worklist Items',
    component: 'DataTable',
    relatedCollection: WORK_ORDER_ITEM,
    dataTable: {
      sort: { field: 'allocation', order: 1 },
      actions: null,
      columns: relatedListColumns(),
      groupBy: null,
      detailPanel: null,
      recordLinkField: 'name',
      relatedTransfer: null,
    },
  }
}

function paramRelatedList(): Json {
  return {
    id: newId('fld'),
    span: 12,
    field: 'work_order_item_param_item',
    label: 'Test Parameters',
    component: 'DataTable',
    relatedCollection: PARAM_ENTITY,
    dataTable: {
      sort: { field: 'parameter.sort', order: 1 },
      actions: null,
      columns: [
        { field: 'name', header: 'Name', enabled: true, component: 'InputText' },
        {
          field: 'parameter',
          header: 'Parameter',
          enabled: true,
          component: 'AutoComplete',
          relatedCollection: 'test_parameter',
        },
        {
          field: 'result',
          header: 'Result',
          enabled: true,
          component: 'InputText',
          inlineEditable: true,
        },
        {
          field: 'result_interpretation',
          header: 'Result Interpretation',
          enabled: true,
          component: 'InputText',
        },
        {
          field: 'worklist',
          header: 'Worklist',
          enabled: true,
          component: 'AutoComplete',
          relatedCollection: WORKLIST_ENTITY,
        },
      ],
      groupBy: null,
      detailPanel: null,
      recordLinkField: 'name',
      relatedTransfer: null,
    },
  }
}

function replaceWorklistItemsRelatedList(payload: unknown): {
  next: Json
  changed: boolean
} {
  const root = asObject(payload)
  let changed = false
  const walk = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(walk)
    const row = { ...(node as Json) }
    if (
      row.component === 'DataTable'
      && (
        String(row.relatedCollection ?? '') === WORKLIST_ITEM
        || String(row.field ?? '') === 'worklist_item_worklist_id'
      )
    ) {
      changed = true
      return {
        ...worklistItemsRelatedList(),
        id: typeof row.id === 'string' ? row.id : newId('fld'),
      }
    }
    for (const [key, value] of Object.entries(row)) {
      row[key] = walk(value)
    }
    return row
  }
  return { next: asObject(walk(root)), changed }
}

function replaceWorkOrderItemWorklistRelatedList(payload: unknown): {
  next: Json
  changed: boolean
} {
  const root = asObject(payload)
  let changed = false
  let hasWorklist = false
  let hasAllocation = false
  let hasParams = false

  const walk = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) {
      const next: unknown[] = []
      for (const item of node) {
        const row = asObject(item)
        if (
          row.component === 'DataTable'
          && String(row.relatedCollection ?? '') === WORKLIST_ITEM
        ) {
          changed = true
          next.push({
            id: newId('fld'),
            span: 6,
            field: WORKLIST_FIELD,
            label: 'Worklist',
            component: 'AutoComplete',
            relatedCollection: WORKLIST_ENTITY,
          })
          next.push({
            id: newId('fld'),
            span: 6,
            field: ALLOCATION_FIELD,
            label: 'Allocation',
            component: 'InputText',
          })
          hasWorklist = true
          hasAllocation = true
          continue
        }
        next.push(walk(item))
      }
      return next
    }
    const row = { ...(node as Json) }
    if (row.field === WORKLIST_FIELD) hasWorklist = true
    if (row.field === ALLOCATION_FIELD) hasAllocation = true
    if (
      row.component === 'DataTable'
      && String(row.relatedCollection ?? '') === PARAM_ENTITY
    ) {
      hasParams = true
    }
    for (const [key, value] of Object.entries(row)) {
      row[key] = walk(value)
    }
    return row
  }

  const next = asObject(walk(root))
  const sections = Array.isArray(next.sections) ? [...next.sections] : []
  if (!sections.length) return { next, changed }

  const first = asObject(sections[0])
  const groups = Array.isArray(first.groups) ? [...first.groups] : []
  if (!groups.length) return { next, changed }
  const group = asObject(groups[0])
  const fields = Array.isArray(group.fields) ? [...group.fields] : []

  if (!hasWorklist) {
    fields.push({
      id: newId('fld'),
      span: 6,
      field: WORKLIST_FIELD,
      label: 'Worklist',
      component: 'AutoComplete',
      relatedCollection: WORKLIST_ENTITY,
    })
    changed = true
  }
  if (!hasAllocation) {
    fields.push({
      id: newId('fld'),
      span: 6,
      field: ALLOCATION_FIELD,
      label: 'Allocation',
      component: 'InputText',
    })
    changed = true
  }
  if (!hasParams) {
    fields.push(paramRelatedList())
    changed = true
  }

  groups[0] = { ...group, fields }
  sections[0] = { ...first, groups }
  return { next: { ...next, sections }, changed }
}

function ensureWorkOrderItemFormFields(payload: unknown): {
  next: Json
  changed: boolean
} {
  const root = asObject(payload)
  const sections = Array.isArray(root.sections) ? [...root.sections] : []
  if (!sections.length) return { next: root, changed: false }
  const first = asObject(sections[0])
  const groups = Array.isArray(first.groups) ? [...first.groups] : []
  if (!groups.length) return { next: root, changed: false }
  const group = asObject(groups[0])
  const fields = Array.isArray(group.fields) ? [...group.fields] : []
  const names = new Set(fields.map((field) => String(asObject(field).field ?? '')))
  let changed = false
  if (!names.has(WORKLIST_FIELD)) {
    fields.push({
      id: newId('fld'),
      span: 6,
      field: WORKLIST_FIELD,
      label: 'Worklist',
      component: 'AutoComplete',
      relatedCollection: WORKLIST_ENTITY,
    })
    changed = true
  }
  if (!names.has(ALLOCATION_FIELD)) {
    fields.push({
      id: newId('fld'),
      span: 6,
      field: ALLOCATION_FIELD,
      label: 'Allocation',
      component: 'InputText',
    })
    changed = true
  }
  if (!changed) return { next: root, changed: false }
  groups[0] = { ...group, fields }
  sections[0] = { ...first, groups }
  return { next: { ...root, sections }, changed: true }
}

function scrubWorklistItemFromPayload(payload: unknown): {
  next: unknown
  changed: boolean
} {
  let changed = false
  const walk = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) {
      const next: unknown[] = []
      for (const item of node) {
        const row = asObject(item)
        if (
          String(row.field ?? '') === WORKLIST_ITEM
          || String(row.relatedCollection ?? '') === WORKLIST_ITEM
        ) {
          changed = true
          continue
        }
        next.push(walk(item))
      }
      return next
    }
    const row = { ...(node as Json) }
    for (const [key, value] of Object.entries(row)) {
      row[key] = walk(value)
    }
    return row
  }
  return { next: walk(payload), changed }
}

async function updateLayout(
  id: string,
  transform: (payload: unknown) => { next: unknown; changed: boolean },
  label: string,
): Promise<void> {
  const rows = await query<{ payload: unknown }>(
    `SELECT payload FROM public.layout_settings WHERE id = $1::uuid`,
    [id],
  )
  const row = rows[0]
  if (!row) {
    console.log(`Layout ${label} (${id}) not found; skip`)
    return
  }
  const result = transform(row.payload)
  if (!result.changed) {
    console.log(`Layout ${label} already updated`)
    return
  }
  await query(
    `UPDATE public.layout_settings
        SET payload = $2::jsonb, updated_at = NOW()
      WHERE id = $1::uuid`,
    [id, JSON.stringify(result.next)],
  )
  console.log(`Updated layout ${label}`)
}

function rewriteDocNode(node: unknown): unknown {
  if (typeof node === 'string') {
    return node
      .replaceAll('worklist_item_worklist_id', 'work_order_item_worklist')
      .replaceAll('$item.test_id', '$test_id')
      .replaceAll('$item.specimen_id', '$specimen_id')
      .replaceAll('$item.specimen', '$specimen')
      .replaceAll('$item.work_order_id.patient', '$work_order_id.patient')
      .replaceAll('$item.work_order_id.account', '$work_order_id.account')
      .replaceAll('$item.urgently', '$urgently')
      .replaceAll('$status', '$test_status_id')
  }
  if (Array.isArray(node)) return node.map(rewriteDocNode)
  if (!node || typeof node !== 'object') return node
  const row = node as Json
  const next: Json = {}
  for (const [key, value] of Object.entries(row)) {
    next[key] = rewriteDocNode(value)
  }
  if (next._source === 'worklist_item_worklist_id') {
    next._source = 'work_order_item_worklist'
  }
  return next
}

async function updateWorklistReport(): Promise<void> {
  const rows = await query<{
    field_mapping: unknown
    body: unknown
  }>(
    `SELECT field_mapping, body
       FROM crm_schema.doc_template
      WHERE record_id = $1
      LIMIT 1`,
    [WORKLIST_REPORT_ID],
  )
  const row = rows[0]
  if (!row) {
    console.log('Worklist report template not found; skip')
    return
  }
  const nextMapping = rewriteDocNode(row.field_mapping)
  const nextBody = rewriteDocNode(row.body)
  const changed =
    JSON.stringify(nextMapping) !== JSON.stringify(row.field_mapping)
    || JSON.stringify(nextBody) !== JSON.stringify(row.body)
  if (!changed) {
    console.log('Worklist report already maps work_order_item')
    return
  }
  await query(
    `UPDATE crm_schema.doc_template
        SET field_mapping = $2::jsonb,
            body = $3::jsonb,
            data = COALESCE(data, '{}'::jsonb)
              || jsonb_build_object(
                   'field_mapping', $2::jsonb,
                   'body', $3::jsonb
                 ),
            updated_at = NOW()
      WHERE record_id = $1`,
    [WORKLIST_REPORT_ID, JSON.stringify(nextMapping), JSON.stringify(nextBody)],
  )
  console.log('Updated Worklist report mapping to work_order_item')
}

async function dropWorklistItemField(): Promise<void> {
  const fields = await listRegistryFields(PARAM_ENTITY)
  if (!fields.some((field) => field.apiName === WORKLIST_ITEM)) {
    console.log('Param field worklist_item already removed')
    return
  }
  await deleteRegistryField(PARAM_ENTITY, WORKLIST_ITEM, { applyDdl: true })
  console.log('Deleted work_order_item_param.worklist_item')
}

async function dropWorklistItemEntity(): Promise<void> {
  await query(
    `DELETE FROM public.layout_settings WHERE entity_api_name = $1`,
    [WORKLIST_ITEM],
  )
  await query(
    `DELETE FROM public.role_permissions WHERE entity_api_name = $1`,
    [WORKLIST_ITEM],
  )
  await query(
    `DELETE FROM public.recent_record_views WHERE collection = $1`,
    [WORKLIST_ITEM],
  )
  if (!(await entityExists(WORKLIST_ITEM))) {
    console.log('Entity worklist_item already deleted')
    return
  }
  await deleteRegistryEntity(WORKLIST_ITEM, { dropPhysical: true })
  console.log('Deleted entity worklist_item')
}

await ensureWorkOrderItemFields()
await backfillWorkOrderItems()
await collapseDuplicateParams()
await stampParamWorklistFromItem()
await ensureParamUniqueGroup()
await ensureStampAutomation()
await updateLayout(
  WORKLIST_RELATED_LAYOUT_ID,
  replaceWorklistItemsRelatedList,
  'Worklist related list',
)
await updateLayout(
  WOI_FULL_LAYOUT_ID,
  ensureWorkOrderItemFormFields,
  'Work order item full form',
)
await updateLayout(
  WOI_RELATED_LAYOUT_ID,
  replaceWorkOrderItemWorklistRelatedList,
  'Work order item related layout',
)
await updateLayout(
  PARAM_FULL_LAYOUT_ID,
  scrubWorklistItemFromPayload,
  'Param full form',
)
await updateLayout(
  PARAM_LIST_LAYOUT_ID,
  scrubWorklistItemFromPayload,
  'Param list',
)
await updateWorklistReport()
await dropWorklistItemField()
await dropWorklistItemEntity()

const verify = await query(
  `SELECT woi.name, woi.worklist, w.name AS worklist_name, woi.allocation, woi.test_status_id
     FROM crm_schema.work_order_item woi
     LEFT JOIN crm_schema.worklist w ON w.record_id = woi.worklist
    WHERE COALESCE(woi.is_deleted, false) = false
    ORDER BY woi.name`,
)
console.log('VERIFY_ITEMS', JSON.stringify(verify, null, 2))

const leftover = await query<{ exists: boolean }>(
  `SELECT EXISTS (
     SELECT 1 FROM public.entities
      WHERE api_name = 'worklist_item' AND deleted_at IS NULL
   ) AS exists`,
)
console.log('WORKLIST_ITEM_ACTIVE', leftover[0]?.exists === true)

await pool.end()
