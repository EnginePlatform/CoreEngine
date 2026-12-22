import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { signAssetTicket, verifyAssetTicket } from './assetTicket.js'

const ORIGINAL_SECRET = process.env.AUTH_JWT_SECRET

describe('assetTicket', () => {
  beforeEach(() => {
    process.env.AUTH_JWT_SECRET = 'test-jwt-secret-at-least-32-chars!!'
  })

  afterEach(() => {
    if (ORIGINAL_SECRET === undefined) delete process.env.AUTH_JWT_SECRET
    else process.env.AUTH_JWT_SECRET = ORIGINAL_SECRET
  })

  it('accepts a fresh ticket for the same file and user', () => {
    const ticket = signAssetTicket({ fileId: 'file-1', userId: 'u1', nowSec: 1_000 })
    expect(
      verifyAssetTicket({
        fileId: 'file-1',
        uid: ticket.uid,
        exp: ticket.exp,
        sig: ticket.sig,
        nowSec: 1_010,
      }),
    ).toEqual({ userId: 'u1' })
  })

  it('rejects newline-bearing ids and keeps payloads unambiguous', () => {
    expect(() =>
      signAssetTicket({ fileId: 'file-1\nspoof', userId: 'u1', nowSec: 1_000 }),
    ).toThrow(/newlines/)
    const ticket = signAssetTicket({ fileId: 'file-1', userId: 'u1', nowSec: 1_000 })
    expect(
      verifyAssetTicket({
        fileId: 'file-1\nspoof',
        uid: ticket.uid,
        exp: ticket.exp,
        sig: ticket.sig,
        nowSec: 1_010,
      }),
    ).toBeNull()
  })

  it('rejects a ticket for a different file or an expired ticket', () => {
    const ticket = signAssetTicket({ fileId: 'file-1', userId: 'u1', nowSec: 1_000 })
    expect(
      verifyAssetTicket({
        fileId: 'file-2',
        uid: ticket.uid,
        exp: ticket.exp,
        sig: ticket.sig,
        nowSec: 1_010,
      }),
    ).toBeNull()
    expect(
      verifyAssetTicket({
        fileId: 'file-1',
        uid: ticket.uid,
        exp: ticket.exp,
        sig: ticket.sig,
        nowSec: ticket.exp + 1,
      }),
    ).toBeNull()
  })
})
