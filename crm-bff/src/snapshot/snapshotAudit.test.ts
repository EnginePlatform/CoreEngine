import { describe, expect, it } from 'vitest'
import {
  diffSnapshotConfig,
  emptySnapshotConfigSummary,
  hashSnapshotBody,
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
