import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../db/pool.js', () => ({
  query: vi.fn(),
}))

vi.mock('./fieldMeta.js', () => ({
  loadEntityFieldMeta: vi.fn(),
  clearComputedFieldMetaCache: vi.fn(),
}))

vi.mock('../services/rowLevelSecurity.js', () => ({
  entityIsLocationScoped: vi.fn(),
  entityHasLocationField: vi.fn(),
}))

vi.mock('../schema/crmStorage.js', async () => {
  const actual = await vi.importActual<typeof import('../schema/crmStorage.js')>(
    '../schema/crmStorage.js',
  )
  return {
    ...actual,
    resolveRecordRelation: vi.fn(),
  }
})

import { query } from '../db/pool.js'
import {
  resolveRecordRelation,
  type CrmRecordRelation,
} from '../schema/crmStorage.js'
import {
  entityHasLocationField,
  entityIsLocationScoped,
} from '../services/rowLevelSecurity.js'
import { loadEntityFieldMeta } from './fieldMeta.js'
import {
  applyAutoNumbersOnCreate,
  resyncAutoNumberCountersFromRecords,
} from './applyAutoNumber.js'

const NAME_FIELD = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0001',
  apiName: 'name',
  fieldType: 'STRING',
  interface: 'input',
  readonly: true,
  options: {
    computeMode: 'autoNumber',
    autoNumber: { displayFormat: '{0000}', startingNumber: 1 },
  },
}

describe('applyAutoNumbersOnCreate shared high-water', () => {
  beforeEach(() => {
    vi.mocked(query).mockReset()
    vi.mocked(loadEntityFieldMeta).mockReset()
    vi.mocked(entityIsLocationScoped).mockReset()
    vi.mocked(entityHasLocationField).mockReset()
    vi.mocked(loadEntityFieldMeta).mockResolvedValue([NAME_FIELD])
    vi.mocked(entityIsLocationScoped).mockResolvedValue(false)
    vi.mocked(entityHasLocationField).mockResolvedValue(true)
  })

  it('raises the global counter from per-location buckets before allocating', async () => {
    const sqls: string[] = []
    vi.mocked(query).mockImplementation(async (sql: string) => {
      sqls.push(sql)
      if (sql.includes('RETURNING (next_value - 1)')) {
        return [{ allocated: '161' }]
      }
      if (sql.includes('FROM public.app_locations')) {
        return [{ code: 'MI' }]
      }
      return []
    })

    const next = await applyAutoNumbersOnCreate(
      'test',
      { code: 'Bacterial_Test' },
      { locationId: '1578cc23-9a6f-4704-9838-ceb1e8df4672' },
    )

    expect(next.name).toBe('0161')
    expect(sqls.some((sql) => sql.includes('MAX(c.next_value)'))).toBe(true)
    expect(
      sqls.some(
        (sql) =>
          sql.includes('INSERT INTO public.field_auto_number_counters') &&
          sql.includes('location_id'),
      ),
    ).toBe(true)
  })
})

describe('resyncAutoNumberCountersFromRecords', () => {
  beforeEach(() => {
    vi.mocked(query).mockReset()
    vi.mocked(loadEntityFieldMeta).mockReset()
    vi.mocked(entityIsLocationScoped).mockReset()
    vi.mocked(entityHasLocationField).mockReset()
    vi.mocked(resolveRecordRelation).mockReset()
    vi.mocked(loadEntityFieldMeta).mockResolvedValue([NAME_FIELD])
    vi.mocked(entityIsLocationScoped).mockResolvedValue(false)
    vi.mocked(entityHasLocationField).mockResolvedValue(true)
    vi.mocked(resolveRecordRelation).mockResolvedValue({
      storage: 'typed',
      relationSql: '"crm_schema"."test"',
      needsEntityFilter: false,
      schema: 'crm_schema',
      table: 'test',
      promoted: [
        {
          apiName: 'name',
          fieldType: 'STRING',
          pgType: 'text',
          needsFkIndex: false,
          needsBtreeIndex: true,
          canDeclareFk: false,
          relatedEntityApiName: null,
          onDelete: null,
          useInSearch: false,
          needsFtsIndex: false,
          ftsConfig: 'simple',
          sensitivity: 0,
        },
      ],
      hasStatus: false,
      hasDeleted: true,
      hasArchived: true,
      hasActive: true,
      displayTemplate: '{{description}}',
    } as CrmRecordRelation)
  })

  it('jumps the shared counter past the highest stored name', async () => {
    const writes: Array<{ sql: string; params?: unknown[] }> = []
    vi.mocked(query).mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('SELECT') && sql.includes('AS value')) {
        return [{ value: '0001' }, { value: '0160' }, { value: 'legacy' }]
      }
      writes.push({ sql, params })
      return []
    })

    await resyncAutoNumberCountersFromRecords('test')

    const bump = writes.find((row) =>
      row.sql.includes('INSERT INTO public.field_auto_number_counters'),
    )
    expect(bump?.params).toEqual([NAME_FIELD.id, null, 161])
  })
})
