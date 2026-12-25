import { afterEach, describe, expect, it } from 'vitest'
import { pool } from '../../db/pool.js'
import { postgresAggregate, postgresFindMany } from './backends/supabase/records.js'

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

function listSql(): string {
  return capturedSql.find((text) => /SELECT count\(\*\)/i.test(text)) ?? capturedSql[0] ?? ''
}

describe('default is_active list filter', () => {
  it('hides inactive rows on a default collection list', async () => {
    captureSql()
    await postgresFindMany('work_order_item', { limit: 1 })
    expect(listSql()).toMatch(/is_active IS TRUE/)
  })

  it('skips the default when includeInactive is true', async () => {
    captureSql()
    await postgresFindMany('work_order_item', { limit: 1, includeInactive: true })
    expect(listSql()).not.toMatch(/is_active IS TRUE/)
  })

  it('honors an explicit is_active = false filter as inactive including null', async () => {
    captureSql()
    await postgresFindMany('work_order_item', {
      limit: 1,
      filter: { is_active: { _eq: false } },
    })
    const sql = listSql()
    expect(sql).not.toMatch(/is_active IS TRUE/)
    expect(sql).toMatch(/is_active IS NOT TRUE/)
  })

  it('skips the default for identity lookups by id', async () => {
    captureSql()
    await postgresFindMany('work_order_item', {
      limit: 1,
      filter: { id: { _in: ['row-1'] } },
    })
    expect(listSql()).not.toMatch(/is_active IS TRUE/)
  })

  it('does not add is_active when the object retired the field', async () => {
    captureSql()
    await postgresFindMany('message', { limit: 1 })
    expect(listSql()).not.toMatch(/is_active IS TRUE/)
  })

  it('applies the default on aggregate queries', async () => {
    captureSql()
    await postgresAggregate('work_order_item', {
      aggregate: { count: '*' },
    })
    const sql = capturedSql.find((text) => /count\(\*\)/i.test(text)) ?? ''
    expect(sql).toMatch(/is_active IS TRUE/)
  })
})
