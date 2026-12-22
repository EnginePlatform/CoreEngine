/**
 * Short-lived HMAC tickets for GET /assets/:id so <img> tags do not carry
 * the session JWT in the query string.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { authJwtSecret } from '../auth/jwt.js'

export const ASSET_TICKET_TTL_SEC = 60
const ASSET_TICKET_USE = 'asset'

function b64url(input: Buffer): string {
  return input
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

function lengthPrefixed(value: string): string {
  return `${value.length}:${value}`
}

function ticketPayload(fileId: string, userId: string, exp: number): string {
  return [
    lengthPrefixed(ASSET_TICKET_USE),
    lengthPrefixed(fileId),
    lengthPrefixed(userId),
    String(exp),
  ].join('|')
}

export function signAssetTicket(input: {
  fileId: string
  userId: string
  nowSec?: number
}): { exp: number; uid: string; sig: string } {
  const fileId = String(input.fileId || '').trim()
  const userId = String(input.userId || '').trim()
  if (!fileId || !userId) {
    throw new Error('fileId and userId are required')
  }
  if (/[\r\n]/.test(fileId) || /[\r\n]/.test(userId)) {
    throw new Error('fileId and userId must not contain newlines')
  }
  const now = input.nowSec ?? Math.floor(Date.now() / 1000)
  const exp = now + ASSET_TICKET_TTL_SEC
  const sig = b64url(
    createHmac('sha256', authJwtSecret())
      .update(ticketPayload(fileId, userId, exp))
      .digest(),
  )
  return { exp, uid: userId, sig }
}

export function verifyAssetTicket(input: {
  fileId: string
  uid: unknown
  exp: unknown
  sig: unknown
  nowSec?: number
}): { userId: string } | null {
  const fileId = String(input.fileId || '').trim()
  const userId = String(input.uid ?? '').trim()
  const sig = String(input.sig ?? '').trim()
  const exp = Number(input.exp)
  if (!fileId || !userId || !sig || !Number.isFinite(exp)) return null
  if (/[\r\n]/.test(fileId) || /[\r\n]/.test(userId)) return null
  const now = input.nowSec ?? Math.floor(Date.now() / 1000)
  if (exp < now) return null
  if (exp > now + ASSET_TICKET_TTL_SEC + 5) return null

  let expected: Buffer
  try {
    expected = createHmac('sha256', authJwtSecret())
      .update(ticketPayload(fileId, userId, exp))
      .digest()
  } catch {
    return null
  }

  let actual: Buffer
  try {
    const padded = sig.replace(/-/g, '+').replace(/_/g, '/')
    const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4))
    actual = Buffer.from(padded + pad, 'base64')
  } catch {
    return null
  }
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null
  }
  return { userId }
}
