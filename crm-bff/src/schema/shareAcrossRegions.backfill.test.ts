import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
}))

vi.mock('../computed/fieldMeta.js', () => ({
  clearComputedFieldMetaCache: vi.fn(),
}))
vi.mock('../computed/applyAutoNumber.js', () => ({
  ensureAutoNumberCounter: vi.fn(),
}))
vi.mock('../computed/autoNumberFormat.js', () => ({
  buildAutoNumberFieldOptions: vi.fn(),
}))
vi.mock('../adapters/records/relations.js', () => ({
  clearRecordRelationsCache: vi.fn(),
}))
vi.mock('./ddlSync.js', () => ({
  applyDdlActions: vi.fn(),
  planEntityDdlSync: vi.fn(async () => []),
}))
vi.mock('./uniqueGroups.js', () => ({
  applyUniqueIndexActions: vi.fn(),
  planUniqueIndexActions: vi.fn(async () => []),
}))
vi.mock('./crmStorage.js', async () => {
  const actual = await vi.importActual<typeof import('./crmStorage.js')>(
    './crmStorage.js',
  )
  return {
    ...actual,
    clearCrmStorageCache: vi.fn(),
  }
})

import {
  backfillNullLocationIdsForEntity,
  resolveDefaultLocationIdForBackfill,
  shouldOmitLocationSystemField,
  syncEntityLocationFieldForShareFlag,
} from './entityRegistry.js'

describe('shareAcrossLocations NULL location backfill', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('prefers Default location then falls back to first active', async () => {
    query.mockResolvedValueOnce([{ id: 'loc-default' }])
    await expect(resolveDefaultLocationIdForBackfill()).resolves.toBe(
      'loc-default',
    )

    query.mockResolvedValueOnce([])
    query.mockResolvedValueOnce([{ id: 'loc-como' }])
    await expect(resolveDefaultLocationIdForBackfill()).resolves.toBe('loc-como')
  })

  it('stamps NULL location_id on typed crm_schema tables', async () => {
    query
      .mockResolvedValueOnce([{ id: 'loc-default' }]) // resolveDefault
      .mockResolvedValueOnce([{ column_name: 'location_id' }]) // information_schema
      .mockResolvedValueOnce([{ id: 'row-1' }, { id: 'row-2' }]) // UPDATE RETURNING

    const count = await backfillNullLocationIdsForEntity('patient', {
      storage: 'typed',
    })
    expect(count).toBe(2)
    expect(String(query.mock.calls[2]?.[0])).toMatch(/SET location_id/)
    expect(query.mock.calls[2]?.[1]).toEqual(['loc-default'])
  })

  it('stamps NULL location_id on jsonb business_records', async () => {
    query
      .mockResolvedValueOnce([{ id: 'loc-default' }])
      .mockResolvedValueOnce([{ id: 'br-1' }])

    const count = await backfillNullLocationIdsForEntity('legacy_obj', {
      storage: 'jsonb',
    })
    expect(count).toBe(1)
    expect(String(query.mock.calls[1]?.[0])).toMatch(/business_records/)
  })
})

describe('shouldOmitLocationSystemField', () => {
  it('omits only hardcoded document catalogs, not Share On', () => {
    expect(shouldOmitLocationSystemField('profile')).toBe(true)
    expect(shouldOmitLocationSystemField('doc_template')).toBe(true)
    expect(
      shouldOmitLocationSystemField('order', { shareAcrossLocations: true }),
    ).toBe(false)
    expect(
      shouldOmitLocationSystemField('order', { shareAcrossLocations: false }),
    ).toBe(false)
  })
})

describe('syncEntityLocationFieldForShareFlag', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('Share On ensures location_id field (no DELETE)', async () => {
    query
      .mockResolvedValueOnce([
        { id: 'ent-1', backend_config: { shareAcrossLocations: true } },
      ])
      .mockResolvedValue([]) // remaining queries

    await syncEntityLocationFieldForShareFlag('order', true)

    const sqlCalls = query.mock.calls.map((c) => String(c[0]))
    expect(sqlCalls.some((s) => /DELETE FROM public\.fields/.test(s))).toBe(
      false,
    )
    const insertFields = query.mock.calls.find((c) =>
      /INSERT INTO public\.fields/.test(String(c[0])),
    )
    expect(insertFields).toBeTruthy()
    expect(insertFields?.[1]).toEqual(
      expect.arrayContaining(['location_id']),
    )
    expect(
      sqlCalls.some((s) => /SET location_id/.test(s) && /IS NULL/.test(s)),
    ).toBe(false)
  })

  it('Share Off ensures field and does not delete location_id', async () => {
    query.mockImplementation(async (sql: unknown) => {
      const text = String(sql)
      if (text.includes('FROM public.entities') && text.includes('api_name')) {
        return [{ id: 'ent-1', backend_config: { storage: 'typed' } }]
      }
      if (text.includes('FROM public.app_locations')) {
        return [{ id: 'loc-default' }]
      }
      if (text.includes('information_schema.columns')) {
        return [{ column_name: 'location_id' }]
      }
      if (text.includes('UPDATE crm_schema') && text.includes('location_id')) {
        return [{ id: 'row-1' }]
      }
      return []
    })

    await syncEntityLocationFieldForShareFlag('patient', false)

    const sqlCalls = query.mock.calls.map((c) => String(c[0]))
    expect(sqlCalls.some((s) => /DELETE FROM public\.fields/.test(s))).toBe(
      false,
    )
    const insertFields = query.mock.calls.find((c) =>
      /INSERT INTO public\.fields/.test(String(c[0])),
    )
    expect(insertFields).toBeTruthy()
    expect(insertFields?.[1]).toEqual(
      expect.arrayContaining(['location_id']),
    )
  })
})
