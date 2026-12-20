/**
 * Setup approach: denormalize Worklist onto Work order item param so the
 * Worklist page can show every param assigned through its Worklist items.
 *
 * Idempotent:
 * - creates Lookup work_order_item_param.worklist → worklist
 * - stamps worklist from worklist_item.worklist_id (automation + backfill)
 * - adds the related DataTable on the Worklist Block Layout
 *
 * Usage (from repo root):
 *   npx --prefix ./crm-bff tsx --env-file=.env --env-file=supabase/.env ./crm-bff/scripts/ensure-worklist-param-related-list.mts
 */
import { randomUUID } from 'node:crypto'
import { query, pool } from '../src/db/pool.js'
import {
  createRegistryField,
  listRegistryFields,
} from '../src/schema/fieldRegistry.js'
import {
  loadEntityAutomations,
  saveEntityAutomations,
  type EntityRecordAutomation,
} from '../src/schema/recordAutomations.js'

const PARAM_ENTITY = 'work_order_item_param'
const WORKLIST_ENTITY = 'worklist'
const WORKLIST_FIELD = 'worklist'
const AUTOMATION_ID = 'stamp_worklist_from_item'
const RELATED_FIELD_KEY = 'work_order_item_param_worklist'
const WORKLIST_RELATED_LAYOUT_ID = '8a36e18f-a37c-4f16-ba2b-f71cb68adf1c'
const PARAM_FULL_LAYOUT_ID = '2968e4df-fbea-49b4-be58-02e228bce370'

type Json = Record<string, unknown>

function asObject(value: unknown): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Json
}

function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`
}

async function ensureWorklistLookup(): Promise<void> {
  const fields = await listRegistryFields(PARAM_ENTITY)
  const existing = fields.find((field) => field.apiName === WORKLIST_FIELD)
  if (existing) {
    console.log(`Field ${PARAM_ENTITY}.${WORKLIST_FIELD} already exists`)
    return
  }
  await createRegistryField(
    PARAM_ENTITY,
    {
      apiName: WORKLIST_FIELD,
      label: 'Worklist',
      type: 'UUID',
      interface: 'select-dropdown-m2o',
      required: false,
      readonly: true,
      isIndexed: true,
      relationKind: 'M2O',
      relatedEntity: WORKLIST_ENTITY,
    },
    { applyDdl: true },
  )
  console.log(`Created Lookup ${PARAM_ENTITY}.${WORKLIST_FIELD} → ${WORKLIST_ENTITY}`)
}

async function ensureStampAutomation(): Promise<void> {
  const current = await loadEntityAutomations(PARAM_ENTITY)
  const nextRule: EntityRecordAutomation = {
    id: AUTOMATION_ID,
    name: 'Stamp Worklist from WorkList item',
    enabled: true,
    sort: 10,
    triggers: ['create', 'update'],
    logic: 'and',
    conditions: [{ field: 'worklist_item', operator: '_nnull' }],
    requireChanged: [],
    setFields: { worklist: '{{worklist_item.worklist_id}}' },
    actions: [],
  }
  const without = current.filter((rule) => rule.id !== AUTOMATION_ID)
  await saveEntityAutomations(PARAM_ENTITY, [...without, nextRule])
  console.log(`Saved automation ${AUTOMATION_ID} on ${PARAM_ENTITY}`)
}

async function backfillWorklist(): Promise<void> {
  const updated = await query<{ record_id: string }>(
    `UPDATE crm_schema.work_order_item_param p
     SET worklist = wi.worklist_id,
         data = COALESCE(p.data, '{}'::jsonb) || jsonb_build_object('worklist', wi.worklist_id),
         updated_at = NOW()
     FROM crm_schema.worklist_item wi
     WHERE wi.record_id = p.worklist_item
       AND (p.worklist IS DISTINCT FROM wi.worklist_id)
     RETURNING p.record_id`,
  )
  console.log(`Backfilled worklist on ${updated.length} param row(s)`)
}

function relatedListField(): Json {
  return {
    id: newId('fld'),
    span: 12,
    field: RELATED_FIELD_KEY,
    label: 'Test Parameters',
    component: 'DataTable',
    relatedCollection: PARAM_ENTITY,
    dataTable: {
      sort: { field: 'parameter.sort', order: 1 },
      actions: null,
      columns: [
        { field: 'name', header: 'Name', enabled: true, component: 'InputText' },
        {
          field: 'worklist_item',
          header: 'WorkList item',
          enabled: true,
          component: 'AutoComplete',
          relatedCollection: 'worklist_item',
        },
        {
          field: 'parameter.sort',
          header: 'Parameter / Sort',
          enabled: true,
          component: 'InputNumber',
        },
        {
          field: 'parameter.group',
          header: 'Parameter / Group',
          enabled: true,
          component: 'InputText',
        },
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
          field: 'reference',
          header: 'Reference',
          enabled: true,
          component: 'AutoComplete',
          relatedCollection: 'test_parameter_reference',
        },
      ],
      groupBy: null,
      detailPanel: null,
      recordLinkField: 'name',
      relatedTransfer: null,
      rowLimit: 50,
    },
  }
}

function hasParamRelatedList(payload: unknown): boolean {
  const walk = (node: unknown): boolean => {
    if (!node || typeof node !== 'object') return false
    if (Array.isArray(node)) return node.some(walk)
    const row = node as Json
    if (
      row.component === 'DataTable'
      && String(row.relatedCollection ?? '') === PARAM_ENTITY
    ) {
      return true
    }
    return Object.values(row).some(walk)
  }
  return walk(payload)
}

async function ensureWorklistRelatedList(): Promise<void> {
  const rows = await query<{ id: string; payload: unknown }>(
    `SELECT id::text AS id, payload
     FROM public.layout_settings
     WHERE id = $1::uuid`,
    [WORKLIST_RELATED_LAYOUT_ID],
  )
  const row = rows[0]
  if (!row) {
    throw new Error(`Worklist related Block Layout ${WORKLIST_RELATED_LAYOUT_ID} not found`)
  }
  if (hasParamRelatedList(row.payload)) {
    console.log('Worklist Block Layout already has Test Parameters related list')
    return
  }

  const root = asObject(row.payload)
  const sections = Array.isArray(root.sections) ? [...root.sections] : []
  const first = asObject(sections[0] ?? { id: 'main', title: 'Worklist', columns: 12 })
  const groups = Array.isArray(first.groups) ? [...first.groups] : []
  groups.push({
    id: newId('grp'),
    title: 'Test Parameters',
    collapsed: false,
    inlineLabels: true,
    fields: [relatedListField()],
  })
  sections[0] = { ...first, groups }
  const next = { ...root, sections }

  await query(
    `UPDATE public.layout_settings
     SET payload = $2::jsonb, updated_at = NOW()
     WHERE id = $1::uuid`,
    [row.id, JSON.stringify(next)],
  )
  console.log(`Updated Worklist Block Layout ${row.id} with Test Parameters related list`)
}

async function ensureParamFormFields(): Promise<void> {
  const rows = await query<{ id: string; payload: unknown }>(
    `SELECT id::text AS id, payload
     FROM public.layout_settings
     WHERE id = $1::uuid`,
    [PARAM_FULL_LAYOUT_ID],
  )
  const row = rows[0]
  if (!row) {
    console.log('Param full Block Layout not found; skip form fields')
    return
  }

  const root = asObject(row.payload)
  const sections = Array.isArray(root.sections) ? [...root.sections] : []
  if (!sections.length) return
  const first = asObject(sections[0])
  const groups = Array.isArray(first.groups) ? [...first.groups] : []
  if (!groups.length) return
  const group = asObject(groups[0])
  const fields = Array.isArray(group.fields) ? [...group.fields] : []
  const names = new Set(
    fields.map((field) => String(asObject(field).field ?? '')),
  )

  let changed = false
  if (!names.has('worklist_item')) {
    fields.unshift({
      id: newId('fld'),
      span: 6,
      field: 'worklist_item',
      label: 'WorkList item',
      component: 'AutoComplete',
      relatedCollection: 'worklist_item',
    })
    changed = true
  }
  if (!names.has(WORKLIST_FIELD)) {
    fields.unshift({
      id: newId('fld'),
      span: 6,
      field: WORKLIST_FIELD,
      label: 'Worklist',
      component: 'AutoComplete',
      relatedCollection: WORKLIST_ENTITY,
      readonly: true,
    })
    changed = true
  }
  if (!changed) {
    console.log('Param Block Layout already shows Worklist / WorkList item')
    return
  }

  groups[0] = { ...group, fields }
  sections[0] = { ...first, groups }
  await query(
    `UPDATE public.layout_settings
     SET payload = $2::jsonb, updated_at = NOW()
     WHERE id = $1::uuid`,
    [row.id, JSON.stringify({ ...root, sections })],
  )
  console.log(`Updated Param Block Layout ${row.id} with Worklist fields`)
}

await ensureWorklistLookup()
await ensureStampAutomation()
await backfillWorklist()
await ensureWorklistRelatedList()
await ensureParamFormFields()

const verify = await query(
  `SELECT p.name, p.worklist, w.name AS worklist_name, p.worklist_item
   FROM crm_schema.work_order_item_param p
   LEFT JOIN crm_schema.worklist w ON w.record_id = p.worklist
   ORDER BY p.name`,
)
console.log('VERIFY', JSON.stringify(verify, null, 2))

await pool.end()
