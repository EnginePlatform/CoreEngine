import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()

vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
  pool: { query: vi.fn(), end: vi.fn() },
}))

import { applyConfigSnapshot } from './applySnapshot.js'
import { exportSelectedRecords, importSelectedRecords } from './records.js'
import { SnapshotHttpError } from './errors.js'
import {
  emptySnapshotConfigSummary,
  promotedAdminRoleNames,
} from './snapshotAudit.js'
import type { MeUser } from '../adapters/usersAdapter.js'

const scopedAdmin = {
  id: 'admin-1',
  accessAllLocations: false,
} as MeUser

const allLocationsAdmin = {
  id: 'admin-1',
  accessAllLocations: true,
} as MeUser

describe('applyConfigSnapshot', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('does not query the database when the body contains records', async () => {
    await expect(
      applyConfigSnapshot({ kernelMigrations: ['a.sql'], records: { item: [] } }),
    ).rejects.toBeInstanceOf(SnapshotHttpError)
    expect(query).not.toHaveBeenCalled()
  })

  it('returns 409 when the snapshot is ahead and does not write', async () => {
    query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('schema_migrations')) return [{ filename: 'a.sql' }]
      throw new Error(`unexpected sql: ${sql}`)
    })
    await expect(
      applyConfigSnapshot({ kernelMigrations: ['a.sql', 'b.sql'], entities: [] }),
    ).rejects.toThrow(/Run registry:migrate on Production/)
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('returns 409 when the target is ahead of the snapshot', async () => {
    query.mockResolvedValue([{ filename: 'a.sql' }, { filename: 'c.sql' }])
    await expect(
      applyConfigSnapshot({ kernelMigrations: ['a.sql'], entities: [], roles: [], tasks: [] }),
    ).rejects.toThrow(/sandbox/)
  })

  it('audits a partial apply when a later step fails after roles', async () => {
    const audits: Array<{ summary: string; after: Record<string, unknown> }> = []
    query.mockImplementation(async (sql: string, params?: unknown[]) => {
      const text = String(sql)
      if (text.includes('INSERT INTO public.config_audits')) {
        audits.push({
          summary: String(params?.[3] ?? ''),
          after: JSON.parse(String(params?.[6] ?? '{}')) as Record<string, unknown>,
        })
        return [{ id: 'audit-1' }]
      }
      if (text.includes('schema_migrations')) return [{ filename: 'a.sql' }]
      if (text.includes('count(*)')) return [{ count: '0' }]
      if (text.includes('SELECT *') && text.includes('app_scheduled_tasks')) {
        throw new Error('tasks boom')
      }
      if (text.includes('FROM public.app_roles') && text.includes('SELECT name')) {
        return [{ name: 'Sales', is_admin: true, can_author_reports: false }]
      }
      return []
    })
    await expect(
      applyConfigSnapshot(
        {
          kernelMigrations: ['a.sql'],
          entities: [],
          platformEntities: [],
          roles: [],
          tasks: [],
          layouts: [],
          navigation: [],
          dashboards: [],
          panels: [],
          reports: [],
          docTemplates: [],
        },
        allLocationsAdmin,
      ),
    ).rejects.toThrow(/snapshot apply failed at tasks/)
    expect(audits).toHaveLength(2)
    expect(audits[0]?.summary).toMatch(/Started config snapshot apply/)
    expect(audits[0]?.after.status).toBe('started')
    expect(audits[1]?.summary).toMatch(/Partial snapshot apply/)
    expect(audits[1]?.summary).toMatch(/failed at tasks/)
    expect(audits[1]?.after.status).toBe('partial')
    expect(audits[1]?.after.failedStep).toBe('tasks')
    expect(String(audits[1]?.after.snapshotHash || '')).toMatch(/^[0-9a-f]{64}$/)
    expect(audits[1]?.after.changed).toBeTruthy()
  })

  it('refuses to apply when the started audit row cannot be written', async () => {
    const sqls: string[] = []
    query.mockImplementation(async (sql: string) => {
      const text = String(sql)
      sqls.push(text)
      if (text.includes('INSERT INTO public.config_audits')) return []
      if (text.includes('schema_migrations')) return [{ filename: 'a.sql' }]
      if (text.includes('count(*)')) return [{ count: '0' }]
      return []
    })
    await expect(
      applyConfigSnapshot(
        {
          kernelMigrations: ['a.sql'],
          entities: [],
          platformEntities: [],
          roles: [],
          tasks: [],
        },
        allLocationsAdmin,
      ),
    ).rejects.toThrow(/Snapshot apply audit write failed/)
    expect(sqls.some((sql) => sql.includes('backend_target'))).toBe(false)
  })

  it('refuses to apply when the before inventory read fails', async () => {
    query.mockImplementation(async (sql: string) => {
      const text = String(sql)
      if (text.includes('schema_migrations')) return [{ filename: 'a.sql' }]
      if (text.includes('display_template, hidden, singleton, backend_config')) {
        throw new Error('connection reset')
      }
      if (text.includes('count(*)')) return [{ count: '0' }]
      return []
    })
    await expect(
      applyConfigSnapshot(
        { kernelMigrations: ['a.sql'], entities: [], roles: [], tasks: [] },
        allLocationsAdmin,
      ),
    ).rejects.toThrow(/connection reset/)
    expect(
      query.mock.calls.some((call) => String(call[0]).includes('INSERT INTO public.config_audits')),
    ).toBe(false)
  })

  it('marks the completion audit incomplete when the after inventory read fails', async () => {
    const audits: Array<{ summary: string; after: Record<string, unknown> }> = []
    let summaryReads = 0
    query.mockImplementation(async (sql: string, params?: unknown[]) => {
      const text = String(sql)
      if (text.includes('INSERT INTO public.config_audits')) {
        audits.push({
          summary: String(params?.[3] ?? ''),
          after: JSON.parse(String(params?.[6] ?? '{}')) as Record<string, unknown>,
        })
        return [{ id: `audit-${audits.length}` }]
      }
      if (text.includes('schema_migrations')) return [{ filename: 'a.sql' }]
      if (text.includes('count(*)')) return [{ count: '0' }]
      if (text.includes('display_template, hidden, singleton, backend_config')) {
        summaryReads += 1
        if (summaryReads > 1) throw new Error('after read boom')
        return []
      }
      if (text.includes("to_regclass('crm_schema.doc_template')")) return [{ exists: false }]
      return []
    })
    await expect(
      applyConfigSnapshot(
        {
          kernelMigrations: ['a.sql'],
          entities: [],
          platformEntities: [],
          roles: [],
          tasks: [],
          layouts: [],
          navigation: [],
          dashboards: [],
          panels: [],
          reports: [],
          docTemplates: [],
        },
        allLocationsAdmin,
      ),
    ).resolves.toEqual({ applied: true })
    expect(audits).toHaveLength(2)
    expect(audits[1]?.after.status).toBe('incomplete')
    expect(audits[1]?.after.afterReadError).toMatch(/after read boom/)
    expect(audits[1]?.after.changed).toBeNull()
    expect(audits[1]?.summary).toMatch(/Incomplete snapshot apply audit/)
  })
})

describe('importSelectedRecords', () => {
  beforeEach(() => {
    query.mockReset()
    delete process.env.APP_ENV
  })

  it('returns 403 when APP_ENV is not sandbox and does not write', async () => {
    await expect(
      importSelectedRecords({ entities: ['item'], records: {} }, {}),
    ).rejects.toMatchObject({ status: 403 })
    expect(query).not.toHaveBeenCalled()
  })

  it('returns 403 when the caller lacks Access all locations', async () => {
    process.env.APP_ENV = 'sandbox'
    await expect(
      importSelectedRecords({ entities: ['item'], records: {} }, process.env, scopedAdmin),
    ).rejects.toMatchObject({
      status: 403,
      message: /Access all locations/,
    })
    expect(query).not.toHaveBeenCalled()
  })
})

describe('exportSelectedRecords', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('returns 403 when the caller lacks Access all locations', async () => {
    await expect(
      exportSelectedRecords({ entities: ['item'] }, scopedAdmin),
    ).rejects.toMatchObject({
      status: 403,
      message: /Access all locations/,
    })
  })

  it('allows Access all locations to proceed past the scope gate', async () => {
    query.mockResolvedValue([])
    await expect(
      exportSelectedRecords({ entities: ['item'] }, allLocationsAdmin),
    ).resolves.toMatchObject({ order: ['item'] })
  })
})

describe('promotedAdminRoleNames', () => {
  it('lists roles that gained is_admin', () => {
    expect(
      promotedAdminRoleNames(
        {
          ...emptySnapshotConfigSummary(),
          roles: [{ name: 'Sales', isAdmin: false }],
        },
        {
          ...emptySnapshotConfigSummary(),
          roles: [{ name: 'Sales', isAdmin: true }],
        },
      ),
    ).toEqual(['Sales'])
  })
})
