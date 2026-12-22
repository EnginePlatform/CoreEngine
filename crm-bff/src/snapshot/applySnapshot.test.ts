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
    expect(audits).toHaveLength(1)
    expect(audits[0]?.summary).toMatch(/Partial snapshot apply/)
    expect(audits[0]?.summary).toMatch(/failed at tasks/)
    expect(audits[0]?.after.status).toBe('partial')
    expect(audits[0]?.after.failedStep).toBe('tasks')
    expect(String(audits[0]?.after.snapshotHash || '')).toMatch(/^[0-9a-f]{64}$/)
    expect(audits[0]?.after.changed).toBeTruthy()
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
