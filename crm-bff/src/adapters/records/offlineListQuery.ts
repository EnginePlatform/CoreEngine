/**
 * In-memory registry answers for list-SQL unit tests.
 * CI BFF tests run without Postgres; these stubs keep query compilation offline.
 */

type QueryRow = Record<string, unknown>

const ENVELOPE_WITH_ACTIVE = ['status', 'is_deleted', 'is_archived', 'is_active']
const ENVELOPE_WITHOUT_ACTIVE = ['is_deleted', 'is_archived']

const PROMOTED_FIELDS: Record<
  string,
  Array<{
    api_name: string
    field_type: string
    kind: string | null
    related_entity_api_name: string | null
  }>
> = {
  work_order_item: [
    {
      api_name: 'test_id',
      field_type: 'M2O',
      kind: 'M2O',
      related_entity_api_name: 'test',
    },
    {
      api_name: 'location_id',
      field_type: 'M2O',
      kind: 'M2O',
      related_entity_api_name: 'location',
    },
  ],
  equipment_test: [
    {
      api_name: 'test',
      field_type: 'M2O',
      kind: 'M2O',
      related_entity_api_name: 'test',
    },
    {
      api_name: 'equipment_set',
      field_type: 'M2O',
      kind: 'M2O',
      related_entity_api_name: 'equipment_set',
    },
    {
      api_name: 'location_id',
      field_type: 'M2O',
      kind: 'M2O',
      related_entity_api_name: 'location',
    },
  ],
  test: [
    {
      api_name: 'location_id',
      field_type: 'M2O',
      kind: 'M2O',
      related_entity_api_name: 'location',
    },
  ],
  message: [],
}

const M2O_RELATIONS: Record<
  string,
  Array<{
    kind: string
    field_api_name: string
    related_entity_api_name: string
    junction_entity_api_name: null
    meta: null
    entity_api_name: string
  }>
> = {
  work_order_item: [
    {
      kind: 'M2O',
      field_api_name: 'test_id',
      related_entity_api_name: 'test',
      junction_entity_api_name: null,
      meta: null,
      entity_api_name: 'work_order_item',
    },
  ],
  equipment_test: [
    {
      kind: 'M2O',
      field_api_name: 'test',
      related_entity_api_name: 'test',
      junction_entity_api_name: null,
      meta: null,
      entity_api_name: 'equipment_test',
    },
    {
      kind: 'M2O',
      field_api_name: 'equipment_set',
      related_entity_api_name: 'equipment_set',
      junction_entity_api_name: null,
      meta: null,
      entity_api_name: 'equipment_test',
    },
  ],
}

function normalizeSql(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim()
}

function entityName(params: unknown[] | undefined): string {
  return typeof params?.[0] === 'string' ? params[0] : ''
}

function promotedRows(entity: string): QueryRow[] {
  return (PROMOTED_FIELDS[entity] ?? []).map((field) => ({
    api_name: field.api_name,
    field_type: field.field_type,
    options: null,
    is_indexed: false,
    sensitivity: 0,
    kind: field.kind,
    related_entity_api_name: field.related_entity_api_name,
    meta: null,
  }))
}

/** Answer registry / list queries used by postgresFindMany without a live DB. */
export async function offlineListQuery(
  sql: string,
  params?: unknown[],
): Promise<QueryRow[]> {
  const text = normalizeSql(sql)
  const entity = entityName(params)

  if (text.includes('FROM public.app_cache_epochs')) {
    return [{ epoch: 1 }]
  }
  if (text.includes('FROM public.app_locations')) {
    return entity ? [{ id: entity }] : []
  }
  if (
    text.includes('SELECT backend_config, display_template') &&
    text.includes('FROM public.entities')
  ) {
    return [
      {
        backend_config: {
          storage: 'typed',
          schema: 'crm_schema',
          table: entity || 'unknown',
        },
        display_template: null,
      },
    ]
  }
  if (
    text.includes('SELECT api_name, backend_config') &&
    text.includes('FROM public.entities')
  ) {
    return Object.keys(PROMOTED_FIELDS).map((api_name) => ({
      api_name,
      backend_config: { shareAcrossLocations: false },
    }))
  }
  if (text.includes('f.api_name = ANY($2::text[])')) {
    const names =
      entity === 'message' ? ENVELOPE_WITHOUT_ACTIVE : ENVELOPE_WITH_ACTIVE
    return names.map((api_name) => ({ api_name }))
  }
  if (
    text.includes('FROM public.entities e') &&
    text.includes('JOIN public.fields f') &&
    text.includes('LEFT JOIN public.relations r')
  ) {
    return promotedRows(entity)
  }
  if (text.includes("r.kind = 'M2A'")) {
    return []
  }
  if (text.includes('FROM public.relations r')) {
    return M2O_RELATIONS[entity] ?? []
  }
  if (/count\(\*\)/i.test(text)) {
    return [{ count: '0' }]
  }
  return []
}
