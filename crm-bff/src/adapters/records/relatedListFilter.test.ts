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
import { clearRowLevelSecurityCache } from '../../services/rowLevelSecurity.js'
import { postgresFindMany } from './backends/supabase/records.js'

describe('related-list existence filters', () => {
  beforeEach(() => {
    capturedSql.length = 0
    clearCrmStorageCache()
    clearRecordRelationsCache()
    clearRowLevelSecurityCache()
  })

  it('compiles match none as NOT EXISTS', async () => {
    await postgresFindMany('work_order_item', {
      limit: 1,
      filter: {
        _related_list: {
          collection: 'equipment_test',
          parentField: 'test_id',
          relatedField: 'test',
          linkKind: 'shared',
          match: 'none',
        },
      },
    })

    const sql = capturedSql.find((text) => text.includes('NOT EXISTS'))
    expect(sql).toBeTruthy()
    expect(sql).toMatch(/NOT EXISTS/)
    expect(sql).toMatch(/equipment_test/)
    expect(sql).toMatch(/rl0\.is_deleted IS NOT TRUE/)
    expect(sql).toMatch(/rl0\.is_archived IS NOT TRUE/)
    expect(sql).toMatch(/rl0\.is_active IS TRUE/)
    expect(sql).not.toMatch(/equipment_set/)
  })

  it('applies Equipment Test location visibility for a scoped caller', async () => {
    await postgresFindMany('work_order_item', {
      limit: 1,
      access: {
        me: {
          id: 'user-1',
          firstName: null,
          lastName: null,
          email: null,
          adminAccess: true,
          roleId: null,
          roleName: null,
          roleAdminAccess: true,
          canAuthorReports: true,
          mustChangePassword: false,
          accessAllLocations: false,
          locationId: '324235fc-76a0-454c-aecb-29d076a37918',
          currentLocationId: '324235fc-76a0-454c-aecb-29d076a37918',
        },
      },
      filter: {
        _related_list: {
          collection: 'equipment_test',
          parentField: 'test_id',
          relatedField: 'test',
          linkKind: 'shared',
          match: 'none',
        },
      },
    })

    const sql = capturedSql.find((text) => text.includes('NOT EXISTS'))
    expect(sql).toBeTruthy()
    expect(sql).toMatch(/rl0\.location_id/)
    expect(sql).not.toMatch(/es0\.location_id/)
  })

  it('keeps field-based related-list filters as EXISTS', async () => {
    await postgresFindMany('work_order_item', {
      limit: 1,
      filter: {
        _related_list: {
          collection: 'equipment_test',
          parentField: 'test_id',
          relatedField: 'test',
          linkKind: 'shared',
          filter: { equipment_set: { _nnull: true } },
        },
      },
    })

    const sql = capturedSql.find(
      (text) => text.includes('EXISTS') && !text.includes('NOT EXISTS'),
    )
    expect(sql).toBeTruthy()
    expect(sql).toMatch(/EXISTS/)
    expect(sql).not.toMatch(/NOT EXISTS/)
  })
})
