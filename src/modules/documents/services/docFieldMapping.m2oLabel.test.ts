import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RelationDefinition } from '@/interfaces'

const relations: RelationDefinition[] = [
  {
    collection: 'work_order',
    field: 'patient',
    related_collection: 'patient',
    meta: {
      kind: 'M2O',
      many_collection: 'work_order',
      many_field: 'patient',
      one_collection: 'patient',
    },
  },
]

const applyFieldMapping = vi.fn(
  (
    payload: Record<string, unknown>,
    _spec?: unknown,
    _template?: unknown,
  ) => ({
    blocks: [],
    fieldSchemas: {},
    fieldsExport: { values: payload },
  }),
)

vi.mock('@docengine/editor', () => ({
  applyFieldMapping: (...args: unknown[]) =>
    applyFieldMapping(
      ...(args as [Record<string, unknown>, unknown?, unknown?]),
    ),
  buildMappingResultFromRules: vi.fn(),
  buildTemplateExport: vi.fn(),
  getTableMappingSourcePath: vi.fn((value: { _source?: string }) =>
    String(value?._source ?? ''),
  ),
  isFieldMappingSpec: vi.fn(() => false),
  isTableMappingObject: vi.fn(() => false),
  normalizeFieldMappingSpec: vi.fn((value: unknown) => value),
  parseMappingResultToRules: vi.fn(
    (mapping: { sections?: Record<string, Record<string, unknown>> }) => {
      const rules: Array<Record<string, unknown>> = []
      for (const [section, fields] of Object.entries(mapping.sections ?? {})) {
        for (const [field, sourcePath] of Object.entries(fields)) {
          if (typeof sourcePath !== 'string') continue
          rules.push({ section, field, sourcePath })
        }
      }
      return rules
    },
  ),
  toAbsoluteColumnPath: vi.fn((source: string, itemPath: string) => {
    const clean = String(itemPath ?? '').trim()
    if (!source) return clean.replace(/^\$/, '')
    const relative = clean.startsWith('$') ? clean.slice(1) : clean
    return `${source}.${relative}`
  }),
}))

vi.mock('@/core/graphql/itemsBridge', () => ({
  bridgeReadItem: vi.fn(),
  bridgeReadItems: vi.fn(async () => []),
}))

vi.mock('@/modules/entities/services/collectionSchema', () => ({
  getCachedRelations: vi.fn(async () => relations),
  getCachedCollectionFields: vi.fn(async () => [
    { collection: 'patient', field: 'id', type: 'uuid' },
    { collection: 'patient', field: 'name', type: 'string' },
  ]),
  fetchCollectionDisplayTemplate: vi.fn(async () => '{{name}}'),
  fetchRelatedCollectionOptionById: vi.fn(async () => null),
  listParentRelatedCollections: vi.fn(async () => []),
}))

vi.mock('@/modules/config/utils/recordPageRelatedList', () => ({
  resolveRelatedListDataTableField: vi.fn(async () => null),
}))

vi.mock('@/core/itemGroupPriceTree', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/core/itemGroupPriceTree')>()
  return {
    ...actual,
    resolveItemGroupPriceTreeOptionsFromContext: vi.fn(async () => ({})),
    mappingNeedsItemGroupPriceTree: vi.fn(() => false),
  }
})

describe('applyDocFieldMapping M2O labels', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('maps a whole patient lookup to the display label when nested patient fields are also mapped', async () => {
    const { applyDocFieldMapping } = await import('./docFieldMapping')
    await applyDocFieldMapping(
      'work_order',
      {
        kind: 'field',
        version: 2,
        sections: {
          main: {
            Patient: 'patient',
            Gender: 'patient.gender',
            'Date Of Birth': 'patient.date_of_birth',
          },
        },
      },
      {
        id: 'wo-1',
        patient: {
          id: 'pat-1',
          name: 'Kerol Alisa',
          gender: 'women',
          date_of_birth: '2026-12-01',
        },
      },
      {
        blocks: [],
        fieldSchemas: {
          main_patient: { type: 'text', name: 'Patient' },
          main_gender: { type: 'text', name: 'Gender' },
          main_date_of_birth: { type: 'date', name: 'Date Of Birth' },
        },
      },
    )

    const payload = applyFieldMapping.mock.calls[0]?.[0] as
      | { patient?: Record<string, unknown> }
      | undefined
    const spec = applyFieldMapping.mock.calls[0]?.[1] as
      | { rules?: Array<{ field?: string; sourcePath?: string }> }
      | undefined
    expect(payload?.patient?.__coreEngineDisplayLabel).toBe('Kerol Alisa')
    expect(payload?.patient?.gender).toBe('women')
    expect(
      spec?.rules?.find((rule) => rule.field === 'Patient')?.sourcePath,
    ).toBe('patient.__coreEngineDisplayLabel')
    expect(spec?.rules?.find((rule) => rule.field === 'Gender')?.sourcePath).toBe(
      'patient.gender',
    )
  })
})
