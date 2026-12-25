import { afterEach, describe, expect, it } from 'vitest'
import { pool } from '../../db/pool.js'
import { postgresFindMany } from './backends/supabase/records.js'

const capturedSql: string[] = []
const originalQuery = pool.query.bind(pool)

function captureSql(): void {
  capturedSql.length = 0
  pool.query = ((...args: unknown[]) => {
    capturedSql.push(String(args[0] ?? ''))
    return (originalQuery as (...inner: unknown[]) => unknown)(...args)
  }) as typeof pool.query
}

afterEach(() => {
  pool.query = originalQuery
})

describe('related-list existence filters', () => {
  it('compiles match none as NOT EXISTS', async () => {
    captureSql()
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
    captureSql()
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
    captureSql()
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
