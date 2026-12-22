import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()

vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
  pool: { query: vi.fn(), end: vi.fn() },
}))

import {
  diffSnapshotConfig,
  emptySnapshotConfigSummary,
  hashSnapshotBody,
  isMissingAuditRelation,
  readSnapshotConfigSummary,
} from './snapshotAudit.js'

describe('hashSnapshotBody', () => {
  it('is stable across object key order', () => {
    expect(hashSnapshotBody({ b: 2, a: { d: 4, c: 3 } })).toBe(
      hashSnapshotBody({ a: { c: 3, d: 4 }, b: 2 }),
    )
  })

  it('changes when the snapshot body changes', () => {
    expect(hashSnapshotBody({ roles: [{ name: 'Sales', isAdmin: false }] })).not.toBe(
      hashSnapshotBody({ roles: [{ name: 'Sales', isAdmin: true }] }),
    )
  })
})

describe('diffSnapshotConfig', () => {
  it('lists permission, automation, and field-sensitivity changes', () => {
    const before = {
      ...emptySnapshotConfigSummary(),
      entities: ['patient'],
      roles: [{ name: 'Sales', isAdmin: false }],
      rolePermissionHashes: { Sales: 'perm-before' },
      automationHashes: { patient: 'auto-before' },
      fieldSensitivity: { 'patient.ssn': 0 },
      sectionHashes: {
        ...emptySnapshotConfigSummary().sectionHashes,
        permissions: 'permissions-before',
        automations: 'automations-before',
        fieldSensitivity: 'sensitivity-before',
      },
    }
    const after = {
      ...emptySnapshotConfigSummary(),
      entities: ['patient'],
      roles: [{ name: 'Sales', isAdmin: true }],
      rolePermissionHashes: { Sales: 'perm-after' },
      automationHashes: { patient: 'auto-after' },
      fieldSensitivity: { 'patient.ssn': 2 },
      sectionHashes: {
        ...emptySnapshotConfigSummary().sectionHashes,
        permissions: 'permissions-after',
        automations: 'automations-after',
        fieldSensitivity: 'sensitivity-after',
        roles: 'roles-after',
      },
    }
    expect(diffSnapshotConfig(before, after)).toMatchObject({
      promotedAdminRoles: ['Sales'],
      permissionRoles: ['Sales'],
      automationEntities: ['patient'],
      sensitivityFields: ['patient.ssn'],
      sections: ['fieldSensitivity', 'automations', 'roles', 'permissions'],
    })
  })
})

describe('readSnapshotConfigSummary', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('treats a missing optional table as empty', async () => {
    query.mockImplementation(async (sql: string) => {
      const text = String(sql)
      if (text.includes('count(*)')) {
        if (text.includes('doc_template')) {
          throw new Error('relation "crm_schema.doc_template" does not exist')
        }
        return [{ count: '0' }]
      }
      if (text.includes('crm_schema.doc_template')) {
        throw new Error('relation "crm_schema.doc_template" does not exist')
      }
      return []
    })
    await expect(readSnapshotConfigSummary()).resolves.toMatchObject({
      entities: [],
      docTemplateCount: 0,
    })
  })

  it('fails the inventory read on a non-missing database error', async () => {
    query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('FROM public.entities')) {
        throw new Error('connection reset')
      }
      if (String(sql).includes('count(*)')) return [{ count: '0' }]
      return []
    })
    await expect(readSnapshotConfigSummary()).rejects.toThrow(/connection reset/)
  })
})

describe('isMissingAuditRelation', () => {
  it('matches only missing-table errors for the named relation', () => {
    expect(
      isMissingAuditRelation(
        new Error('relation "public.app_scheduled_tasks" does not exist'),
        /app_scheduled_tasks/i,
      ),
    ).toBe(true)
    expect(isMissingAuditRelation(new Error('connection reset'), /app_scheduled_tasks/i)).toBe(
      false,
    )
  })
})
