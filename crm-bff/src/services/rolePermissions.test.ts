import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchMe = vi.fn()
const query = vi.fn()

vi.mock('../adapters/usersAdapter.js', () => ({
  fetchMe: (...args: unknown[]) => fetchMe(...args),
}))

vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
  pool: { query: vi.fn(), end: vi.fn() },
}))

import { PASSWORD_CHANGE_REQUIRED } from '../auth/accessGuards.js'
import {
  assertEntityPermission,
  assertMeEntityPermission,
  readableEntityNames,
} from './rolePermissions.js'

const nonAdminMe = {
  id: 'user-1',
  adminAccess: false,
  roleId: 'role-1',
  roleAdminAccess: false,
  canAuthorReports: false,
  mustChangePassword: false,
}

describe('assertEntityPermission', () => {
  beforeEach(() => {
    fetchMe.mockReset()
    query.mockReset()
  })

  it('rejects callers with no user id before special-case bypasses', async () => {
    fetchMe.mockResolvedValue({
      id: null,
      adminAccess: false,
      roleId: null,
      roleAdminAccess: false,
      canAuthorReports: false,
      mustChangePassword: false,
    })
    await expect(
      assertEntityPermission({ authorization: null }, 'files', 'read'),
    ).rejects.toThrow('Permission denied: read on files')
  })

  it('denies authenticated files browse without a matrix row (use parent ACL paths)', async () => {
    fetchMe.mockResolvedValue({
      id: 'user-1',
      adminAccess: false,
      roleId: 'role-1',
      roleAdminAccess: false,
      canAuthorReports: false,
      mustChangePassword: false,
    })
    // flags miss + internal-junction parent lookup (files is not a junction)
    query.mockResolvedValue([])
    await expect(
      assertEntityPermission({ authorization: 'Bearer t' }, 'files', 'read'),
    ).rejects.toThrow('Permission denied: read on files')
  })

  it('still allows authenticated users to read users/roles without a matrix row', async () => {
    fetchMe.mockResolvedValue({
      id: 'user-1',
      adminAccess: false,
      roleId: 'role-1',
      roleAdminAccess: false,
      canAuthorReports: false,
      mustChangePassword: false,
    })
    await expect(
      assertEntityPermission({ authorization: 'Bearer t' }, 'users', 'read'),
    ).resolves.toMatchObject({ id: 'user-1' })
    await expect(
      assertEntityPermission({ authorization: 'Bearer t' }, 'roles', 'read'),
    ).resolves.toMatchObject({ id: 'user-1' })
  })

  it('allows non-admins to update their own users record', async () => {
    fetchMe.mockResolvedValue({
      id: 'user-1',
      adminAccess: false,
      roleId: 'role-1',
      roleAdminAccess: false,
      canAuthorReports: false,
      mustChangePassword: false,
    })
    await expect(
      assertEntityPermission(
        { authorization: 'Bearer t' },
        'users',
        'update',
        { recordId: 'user-1' },
      ),
    ).resolves.toMatchObject({ id: 'user-1' })
  })

  it('denies non-admins updating another users record', async () => {
    fetchMe.mockResolvedValue({
      id: 'user-1',
      adminAccess: false,
      roleId: 'role-1',
      roleAdminAccess: false,
      canAuthorReports: false,
      mustChangePassword: false,
    })
    query.mockResolvedValueOnce([]) // userRecordMatchesMe miss
    await expect(
      assertEntityPermission(
        { authorization: 'Bearer t' },
        'users',
        'update',
        { recordId: 'other-user' },
      ),
    ).rejects.toThrow('Permission denied: update on users')
  })

  it('blocks entity access while must_change_password is set', async () => {
    fetchMe.mockResolvedValue({
      id: 'user-1',
      adminAccess: true,
      roleId: 'role-admin',
      roleAdminAccess: true,
      canAuthorReports: true,
      mustChangePassword: true,
    })
    await expect(
      assertEntityPermission({ authorization: 'Bearer t' }, 'account', 'read'),
    ).rejects.toThrow(PASSWORD_CHANGE_REQUIRED)
  })

  it('denies non-admin reads and writes on matrix-excluded entities', async () => {
    fetchMe.mockResolvedValue({
      id: 'user-1',
      adminAccess: false,
      roleId: 'role-1',
      roleAdminAccess: false,
      canAuthorReports: false,
      mustChangePassword: false,
    })
    await expect(
      assertEntityPermission(
        { authorization: 'Bearer t' },
        'doc_template',
        'read',
      ),
    ).rejects.toThrow('Permission denied: read on doc_template')
    await expect(
      assertEntityPermission(
        { authorization: 'Bearer t' },
        'doc_value',
        'read',
      ),
    ).rejects.toThrow('Permission denied: read on doc_value')
    await expect(
      assertEntityPermission({ authorization: 'Bearer t' }, 'Setting', 'update'),
    ).rejects.toThrow('Permission denied: update on Setting')
  })

  it('allows read on internal M2M junction when parent object is readable', async () => {
    fetchMe.mockResolvedValue(nonAdminMe)
    query.mockImplementation(async (sql: string, params?: unknown[]) => {
      const text = String(sql)
      if (text.includes('p.entity_api_name = $2')) {
        const entity = String(params?.[1] ?? '')
        if (entity === 'profile') {
          return [
            {
              can_create: false,
              can_read: true,
              can_update: false,
              can_delete: false,
              can_import: false,
              can_export: false,
            },
          ]
        }
        return []
      }
      if (
        text.includes('parent_api') &&
        text.includes('internal') &&
        String(params?.[0] ?? '') === 'profile_equipment'
      ) {
        return [{ parent_api: 'profile' }]
      }
      return []
    })
    await expect(
      assertEntityPermission(
        { authorization: 'Bearer t' },
        'profile_equipment',
        'read',
      ),
    ).resolves.toMatchObject({ id: 'user-1' })
  })

  it('denies read on internal M2M junction when parent is not readable', async () => {
    fetchMe.mockResolvedValue(nonAdminMe)
    query.mockImplementation(async (sql: string, params?: unknown[]) => {
      const text = String(sql)
      if (text.includes('p.entity_api_name = $2')) return []
      if (
        text.includes('parent_api') &&
        text.includes('internal') &&
        String(params?.[0] ?? '') === 'profile_equipment'
      ) {
        return [{ parent_api: 'profile' }]
      }
      return []
    })
    await expect(
      assertEntityPermission(
        { authorization: 'Bearer t' },
        'profile_equipment',
        'read',
      ),
    ).rejects.toThrow('Permission denied: read on profile_equipment')
  })

  it('denies write on internal M2M junction even when parent is readable', async () => {
    fetchMe.mockResolvedValue(nonAdminMe)
    query.mockResolvedValue([])
    await expect(
      assertEntityPermission(
        { authorization: 'Bearer t' },
        'profile_equipment',
        'create',
      ),
    ).rejects.toThrow('Permission denied: create on profile_equipment')
  })
})

describe('readableEntityNames', () => {
  beforeEach(() => {
    fetchMe.mockReset()
    query.mockReset()
  })

  it('includes internal M2M junctions when the parent is readable', async () => {
    query.mockImplementation(async (sql: string) => {
      const text = String(sql)
      if (text.includes('p.can_read = true')) {
        return [{ entity_api_name: 'profile' }, { entity_api_name: 'equipment_set' }]
      }
      if (text.includes('junction_api') && text.includes('internal')) {
        return [
          { junction_api: 'profile_equipment', parent_api: 'profile' },
          { junction_api: 'other_junction', parent_api: 'other_parent' },
        ]
      }
      return []
    })
    const names = await readableEntityNames(nonAdminMe as never)
    expect(names?.has('profile')).toBe(true)
    expect(names?.has('profile_equipment')).toBe(true)
    expect(names?.has('other_junction')).toBe(false)
  })
})

describe('assertMeEntityPermission junction via parent', () => {
  beforeEach(() => {
    query.mockReset()
  })

  it('does not treat matrix-excluded entities as junction parents', async () => {
    await expect(
      assertMeEntityPermission(nonAdminMe as never, 'doc_template', 'read'),
    ).rejects.toThrow('Permission denied: read on doc_template')
  })
})

describe('assertMeEntityPermission file flags', () => {
  beforeEach(() => {
    query.mockReset()
  })

  function mockFlags(row: Record<string, boolean>): void {
    query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('p.entity_api_name = $2')) return [row]
      return []
    })
  }

  it('allows seeFiles when Read and See files are granted', async () => {
    mockFlags({
      can_create: false,
      can_read: true,
      can_update: false,
      can_delete: false,
      can_import: false,
      can_export: false,
      can_see_files: true,
      can_upload_files: false,
      can_change_files: false,
      can_delete_files: false,
    })
    await expect(
      assertMeEntityPermission(nonAdminMe as never, 'work_order', 'seeFiles'),
    ).resolves.toMatchObject({ id: 'user-1' })
  })

  it('denies seeFiles when the role can read but cannot see files', async () => {
    mockFlags({
      can_create: false,
      can_read: true,
      can_update: true,
      can_delete: true,
      can_import: false,
      can_export: false,
      can_see_files: false,
      can_upload_files: false,
      can_change_files: false,
      can_delete_files: false,
    })
    await expect(
      assertMeEntityPermission(nonAdminMe as never, 'work_order', 'seeFiles'),
    ).rejects.toThrow('Permission denied: seeFiles on work_order')
  })

  it('denies uploadFiles when See files is off even if Upload files is on', async () => {
    mockFlags({
      can_create: false,
      can_read: true,
      can_update: false,
      can_delete: false,
      can_import: false,
      can_export: false,
      can_see_files: false,
      can_upload_files: true,
      can_change_files: false,
      can_delete_files: false,
    })
    await expect(
      assertMeEntityPermission(nonAdminMe as never, 'work_order', 'uploadFiles'),
    ).rejects.toThrow('Permission denied: uploadFiles on work_order')
  })
})
