import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MeUser } from '../adapters/usersAdapter.js'

vi.mock('../db/pool.js', () => ({
  query: vi.fn(async () => []),
}))

vi.mock('../adapters/recordsAdapter.js', () => ({
  findOneRecord: vi.fn(async () => ({ id: 'party-1' })),
}))

vi.mock('../services/fieldSecurity.js', () => ({
  resolveFieldAccess: vi.fn(async () => null),
  redactRecord: vi.fn((record: Record<string, unknown>) => record),
}))

vi.mock('../services/rolePermissions.js', () => ({
  assertMeEntityPermission: vi.fn(async (me: MeUser) => me),
}))

vi.mock('../services/rowLevelSecurity.js', () => ({
  assertOwnerAccessIfNeeded: vi.fn(async () => undefined),
}))

import { redactRecord, resolveFieldAccess } from '../services/fieldSecurity.js'
import { assertOwnerAccessIfNeeded } from '../services/rowLevelSecurity.js'
import {
  clampArchiveLimit,
  filterArchiveListBody,
  sanitizeArchiveDetailBody,
} from './archiveAccess.js'

const me: MeUser = {
  id: 'u1',
  email: 'u@example.com',
  firstName: null,
  lastName: null,
  roleId: 'r1',
  roleName: 'Sales',
  locationId: 'loc-1',
  accessAllLocations: false,
  adminAccess: false,
  roleAdminAccess: false,
  canAuthorReports: false,
  mustChangePassword: false,
}

describe('archiveAccess', () => {
  beforeEach(() => {
    vi.mocked(assertOwnerAccessIfNeeded).mockReset()
    vi.mocked(assertOwnerAccessIfNeeded).mockResolvedValue(undefined)
    vi.mocked(resolveFieldAccess).mockReset()
    vi.mocked(resolveFieldAccess).mockResolvedValue(null)
    vi.mocked(redactRecord).mockReset()
    vi.mocked(redactRecord).mockImplementation((record) => record)
  })

  it('clamps archive list limit', () => {
    expect(clampArchiveLimit(undefined)).toBe(50)
    expect(clampArchiveLimit('0')).toBe(1)
    expect(clampArchiveLimit('9999')).toBe(200)
    expect(clampArchiveLimit('25')).toBe(25)
  })

  it('drops list rows the caller cannot read', async () => {
    vi.mocked(assertOwnerAccessIfNeeded).mockImplementation(
      async (_entity, _access, record) => {
        if (String(record.owner_id) !== 'u1') {
          throw new Error('Permission denied: read on opportunity')
        }
      },
    )
    const body = await filterArchiveListBody(me, 'opportunity', {
      records: [
        { recordId: 'a', ownerId: 'u1', record: { name: 'Mine' } },
        { recordId: 'b', ownerId: 'other', record: { name: 'Theirs' } },
      ],
    })
    expect(body).toEqual({
      records: [{ recordId: 'a', ownerId: 'u1', record: { name: 'Mine', id: 'a', owner_id: 'u1', location_id: null } }],
    })
  })

  it('redacts unreadable parent fields on list rows', async () => {
    vi.mocked(redactRecord).mockImplementation((record) => {
      const next = { ...record }
      delete next.secret
      return next
    })
    const body = (await filterArchiveListBody(me, 'opportunity', {
      records: [
        {
          recordId: 'a',
          ownerId: 'u1',
          record: { name: 'Mine', secret: 'pii' },
        },
      ],
    })) as { records: Array<{ record: Record<string, unknown> }> }
    expect(body.records[0]?.record.secret).toBeUndefined()
    expect(body.records[0]?.record.name).toBe('Mine')
  })

  it('refuses detail when owner RLS fails', async () => {
    vi.mocked(assertOwnerAccessIfNeeded).mockRejectedValue(
      new Error('Permission denied: read on opportunity'),
    )
    await expect(
      sanitizeArchiveDetailBody(me, 'opportunity', {
        recordId: 'b',
        payload: { record: { owner_id: 'other' } },
      }),
    ).resolves.toEqual({
      ok: false,
      status: 403,
      error: 'Permission denied: read on opportunity',
    })
  })
})
