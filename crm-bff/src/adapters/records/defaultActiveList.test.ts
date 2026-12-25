import { beforeEach, describe, expect, it, vi } from 'vitest'
import { offlineListQuery } from './offlineListQuery.js'

const capturedSql: string[] = []

vi.mock('../../db/pool.js', () => ({
  query: async (sql: string, params?: unknown[]) => {
    capturedSql.push(String(sql ?? ''))
    return offlineListQuery(sql, params)
  },
  pool: {
    query: async () => ({ rows: [] }),
  },
}))

vi.mock('../../services/cacheEpoch.js', () => ({
  readCacheEpoch: async () => 1,
  bumpCacheEpoch: async () => 1,
}))

import { clearCrmStorageCache } from '../../schema/crmStorage.js'
import { clearRecordRelationsCache } from './relations.js'
import { postgresAggregate, postgresFindMany } from './backends/supabase/records.js'

function listSql(): string {
  return capturedSql.find((text) => /SELECT count\(\*\)/i.test(text)) ?? capturedSql[0] ?? ''
}

describe('default is_active list filter', () => {
  beforeEach(() => {
    capturedSql.length = 0
    clearCrmStorageCache()
    clearRecordRelationsCache()
  })

  it('hides inactive rows on a default collection list', async () => {
    await postgresFindMany('work_order_item', { limit: 1 })
    expect(listSql()).toMatch(/is_active IS TRUE/)
  })

  it('skips the default when includeInactive is true', async () => {
    await postgresFindMany('work_order_item', { limit: 1, includeInactive: true })
    expect(listSql()).not.toMatch(/is_active IS TRUE/)
  })

  it('honors an explicit is_active = false filter as inactive including null', async () => {
    await postgresFindMany('work_order_item', {
      limit: 1,
      filter: { is_active: { _eq: false } },
    })
    const sql = listSql()
    expect(sql).not.toMatch(/is_active IS TRUE/)
    expect(sql).toMatch(/is_active IS NOT TRUE/)
  })

  it('skips the default for identity lookups by id', async () => {
    await postgresFindMany('work_order_item', {
      limit: 1,
      filter: { id: { _in: ['row-1'] } },
    })
    expect(listSql()).not.toMatch(/is_active IS TRUE/)
  })

  it('does not add is_active when the object retired the field', async () => {
    await postgresFindMany('message', { limit: 1 })
    expect(listSql()).not.toMatch(/is_active IS TRUE/)
  })

  it('applies the default on aggregate queries', async () => {
    await postgresAggregate('work_order_item', {
      aggregate: { count: '*' },
    })
    const sql = capturedSql.find((text) => /count\(\*\)/i.test(text)) ?? ''
    expect(sql).toMatch(/is_active IS TRUE/)
  })
})
