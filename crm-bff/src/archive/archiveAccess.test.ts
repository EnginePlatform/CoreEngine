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

vi.mock('../files/fileAccess.js', () => ({
  assertFileReadable: vi.fn(async () => ({ id: 'file-1' })),
}))

import { redactRecord, resolveFieldAccess } from '../services/fieldSecurity.js'
import { assertFileReadable } from '../files/fileAccess.js'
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
    vi.mocked(assertFileReadable).mockReset()
    vi.mocked(assertFileReadable).mockResolvedValue({ id: 'file-1' })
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

  it('drops unknown list item and envelope keys', async () => {
    const body = await filterArchiveListBody(me, 'opportunity', {
      records: [
        {
          recordId: 'a',
          ownerId: 'u1',
          record: { name: 'Mine' },
          files: [{ id: 'secret-file' }],
          extra: 'leak',
        },
      ],
      internalCursor: 'nope',
    })
    expect(body).toEqual({
      records: [
        {
          recordId: 'a',
          ownerId: 'u1',
          record: { name: 'Mine', id: 'a', owner_id: 'u1', location_id: null },
        },
      ],
    })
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

  it('rebuilds detail from sanitized keys and drops the rest', async () => {
    const result = await sanitizeArchiveDetailBody(me, 'opportunity', {
      entity: 'opportunity',
      recordId: 'a',
      locationId: 'loc-1',
      version: 2,
      payload: {
        record: { id: 'a', owner_id: 'u1', name: 'Mine' },
        files: [{ id: 'file-1', filename: 'quote.pdf', secretBlob: 'nope' }],
        extra: { salary: 1 },
      },
      debugSql: 'select 1',
    })
    expect(result).toEqual({
      ok: true,
      body: {
        entity: 'opportunity',
        recordId: 'a',
        locationId: 'loc-1',
        version: 2,
        payload: {
          record: { id: 'a', owner_id: 'u1', name: 'Mine' },
          files: [{ id: 'file-1', filename: 'quote.pdf' }],
        },
      },
    })
  })

  it('drops archive files the caller cannot read', async () => {
    vi.mocked(assertFileReadable).mockRejectedValue(
      new Error('Permission denied: read on files'),
    )
    const result = await sanitizeArchiveDetailBody(me, 'opportunity', {
      recordId: 'a',
      payload: {
        record: { id: 'a', owner_id: 'u1' },
        files: [
          {
            id: 'file-secret',
            filename: 'secret.pdf',
            parent_collection: 'opportunity',
            parent_record_id: 'a',
          },
        ],
      },
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(
        (result.body as { payload: { files: unknown[] } }).payload.files,
      ).toEqual([])
    }
  })

  it('keeps purged parent files after the live file row is gone', async () => {
    vi.mocked(assertFileReadable).mockRejectedValue(
      new Error('File not found: file-old'),
    )
    const result = await sanitizeArchiveDetailBody(me, 'opportunity', {
      recordId: 'a',
      payload: {
        record: { id: 'a', owner_id: 'u1' },
        files: [
          {
            id: 'file-old',
            filename: 'old.pdf',
            parent_collection: 'opportunity',
            parent_record_id: 'a',
          },
          {
            id: 'file-other',
            filename: 'other.pdf',
            parent_collection: 'account',
            parent_record_id: 'acc-9',
          },
        ],
      },
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(
        (result.body as { payload: { files: Array<{ id: string }> } }).payload
          .files,
      ).toEqual([
        {
          id: 'file-old',
          filename: 'old.pdf',
          parent_collection: 'opportunity',
          parent_record_id: 'a',
        },
      ])
    }
  })
})
