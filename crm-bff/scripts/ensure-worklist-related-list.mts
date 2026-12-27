/**
 * Ensure Worklist Block Layout + Record Page expose a Work order item related list.
 * Idempotent: skips when a DataTable for work_order_item already exists.
 *
 * Usage (from crm-bff): npx tsx scripts/ensure-worklist-related-list.mts
 */
import { randomUUID } from 'node:crypto'
import { query } from '../src/db/pool.js'

type Json = Record<string, unknown>

function asObject(value: unknown): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Json
}

function walkFields(obj: unknown, visit: (field: Json) => void): void {
  if (!obj || typeof obj !== 'object') return
  if (Array.isArray(obj)) {
    for (const item of obj) walkFields(item, visit)
    return
  }
  const row = obj as Json
  if (typeof row.field === 'string' || row.component === 'DataTable') {
    visit(row)
  }
  for (const value of Object.values(row)) walkFields(value, visit)
}

function hasWorklistItemRelatedList(payload: unknown): boolean {
  let found = false
  walkFields(payload, (field) => {
    if (
      field.component === 'DataTable'
      && String(field.relatedCollection ?? '') === 'work_order_item'
    ) {
      found = true
    }
  })
  return found
}

function ensureRelatedListOnBlockLayout(payload: unknown): {
  next: Json
  changed: boolean
} {
  const root = asObject(payload)
  if (hasWorklistItemRelatedList(root)) {
    return { next: root, changed: false }
  }

  const relatedField: Json = {
    id: `fld_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
    span: 12,
    field: 'work_order_item_worklist',
    label: 'Worklist Items',
    component: 'DataTable',
    relatedCollection: 'work_order_item',
    dataTable: {
      sort: { field: 'allocation', order: 1 },
      actions: null,
      columns: [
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
          field: 'test_status_id',
          header: 'Test Status',
          enabled: true,
          component: 'AutoComplete',
          relatedCollection: 'test_status',
        },
      ],
      groupBy: null,
      detailPanel: null,
      recordLinkField: 'name',
      relatedTransfer: null,
    },
  }

  const sections = Array.isArray(root.sections) ? [...root.sections] : []
  if (!sections.length) {
    sections.push({
      id: `sec_${randomUUID().replace(/-/g, '').slice(0, 8)}`,
      title: 'Related',
      groups: [
        {
          id: `grp_${randomUUID().replace(/-/g, '').slice(0, 8)}`,
          title: 'Related lists',
          fields: [relatedField],
        },
      ],
    })
  } else {
    const first = asObject(sections[0])
    const groups = Array.isArray(first.groups) ? [...first.groups] : []
    groups.push({
      id: `grp_${randomUUID().replace(/-/g, '').slice(0, 8)}`,
      title: 'Related lists',
      fields: [relatedField],
    })
    sections[0] = { ...first, groups }
  }

  return {
    next: { ...root, sections },
    changed: true,
  }
}

function ensureRelatedListComponentOnPage(
  payload: unknown,
  blockLayoutId: string,
): { next: Json; changed: boolean } {
  const root = asObject(payload)
  const regions = Array.isArray(root.regions) ? [...root.regions] : []

  let hasRelatedList = false
  const walkComponents = (components: unknown): void => {
    if (!Array.isArray(components)) return
    for (const raw of components) {
      const component = asObject(raw)
      if (component.type === 'relatedList') hasRelatedList = true
      if (Array.isArray(component.children)) walkComponents(component.children)
      if (Array.isArray(component.components)) walkComponents(component.components)
    }
  }
  for (const region of regions) {
    const row = asObject(region)
    walkComponents(row.components)
  }
  if (hasRelatedList) {
    return {
      next: {
        ...root,
        pageLayoutId: root.pageLayoutId ?? blockLayoutId,
      },
      changed: root.pageLayoutId !== blockLayoutId && !root.pageLayoutId,
    }
  }

  const relatedComponent = {
    id: `cmp_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
    type: 'relatedList',
    pageLayoutId: blockLayoutId,
  }

  if (!regions.length) {
    regions.push({
      id: 'main',
      components: [
        {
          id: `cmp_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
          type: 'detail',
          pageLayoutId: blockLayoutId,
        },
        relatedComponent,
      ],
    })
  } else {
    const first = asObject(regions[0])
    const components = Array.isArray(first.components)
      ? [...first.components, relatedComponent]
      : [relatedComponent]
    regions[0] = { ...first, components }
  }

  return {
    next: {
      ...root,
      pageLayoutId: root.pageLayoutId ?? blockLayoutId,
      regions,
    },
    changed: true,
  }
}

const blockRows = await query<{ id: string; payload: unknown; role_id: string | null }>(
  `SELECT id::text AS id, payload, role_id::text AS role_id
   FROM public.layout_settings
   WHERE entity_api_name = 'worklist'
     AND group_key = 'entity'
     AND sub_group = 'full'
   ORDER BY role_id NULLS FIRST, updated_at DESC NULLS LAST`,
)

if (!blockRows.length) {
  console.error('No worklist entity/full Block Layout found')
  process.exit(1)
}

let primaryBlockId: string | null = null
for (const row of blockRows) {
  const { next, changed } = ensureRelatedListOnBlockLayout(row.payload)
  if (changed) {
    await query(
      `UPDATE public.layout_settings
       SET payload = $2::jsonb, updated_at = NOW()
       WHERE id = $1::uuid`,
      [row.id, JSON.stringify(next)],
    )
    console.log(`Updated Block Layout ${row.id} with Work order item DataTable`)
  } else {
    console.log(`Block Layout ${row.id} already has Work order item related list`)
  }
  if (!primaryBlockId) primaryBlockId = row.id
}

const pageRows = await query<{ id: string; payload: unknown }>(
  `SELECT id::text AS id, payload
   FROM public.layout_settings
   WHERE entity_api_name = 'worklist'
     AND group_key = 'RecordPage'
   ORDER BY updated_at DESC NULLS LAST
   LIMIT 1`,
)

if (!pageRows.length || !primaryBlockId) {
  console.log('No RecordPage layout to update (Block Layout still updated).')
  process.exit(0)
}

const page = pageRows[0]!
const { next, changed } = ensureRelatedListComponentOnPage(page.payload, primaryBlockId)
if (changed) {
  await query(
    `UPDATE public.layout_settings
     SET payload = $2::jsonb, updated_at = NOW()
     WHERE id = $1::uuid`,
    [page.id, JSON.stringify(next)],
  )
  console.log(`Updated RecordPage ${page.id} with relatedList component`)
} else {
  console.log(`RecordPage ${page.id} already hosts related lists`)
}

process.exit(0)
