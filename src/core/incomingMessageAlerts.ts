/**
 * Poll unread `incoming_message` rows owned by the logged-in session user and
 * emit toast alerts for rows that appear after the session baseline.
 *
 * Background creates (n8n / Activepieces) never hit the SPA mutation path, so
 * record-automation notify cannot reach the owner's open tab.
 *
 * Inbox scope follows the effective user (`currentUserId`): under View-as-role
 * that is the sample user, so previewing Sales receives Sales inbox toasts.
 */

import { canUseBffAuth, readAuthSession } from '@/core/auth/session'
import { currentUserId } from '@/core/currentUser'
import {
  canReadEntity,
  ensureEntityPermissions,
} from '@/core/entityPermissions'
import { plainTextFromHtml } from '@/core/htmlContent'
import {
  canUseRecordsGraphQL,
  fetchRecordsFromGraphQL,
} from '@/core/graphql/recordsApi'

export const INCOMING_MESSAGE_ENTITY = 'incoming_message'
export const INCOMING_MESSAGE_UNREAD_VIEW_ID =
  'c0ffee01-1111-4abc-8def-000000000004'
export const INCOMING_MESSAGE_ALERT_POLL_MS = 10_000
export const INCOMING_MESSAGE_ALERT_SEEN_KEY =
  'crm.incomingMessageAlerts.seenIds.v3'
/**
 * On first poll, toast rows created at/after page load (minus this skew).
 * Cutoff is anchored to session start — not "now" — so a slow first fetch
 * still alerts for messages that arrived while the tab was already open.
 */
export const INCOMING_MESSAGE_ALERT_SEED_GRACE_MS = 60_000
export const INCOMING_MESSAGE_ALERT_BODY_PREVIEW_CHARS = 100
const SEEN_IDS_CAP = 200
const FETCH_LIMIT = 25

export interface IncomingMessageAlert {
  id: string
  /** Raw subject field (empty when unset — do not substitute name/number). */
  subject: string
  /** Plain-text body preview, truncated to {@link INCOMING_MESSAGE_ALERT_BODY_PREVIEW_CHARS}. */
  bodyPreview: string
  fromLabel: string
}

type AlertListener = (alerts: IncomingMessageAlert[]) => void
type UnreadCountListener = (count: number) => void

const listeners = new Set<AlertListener>()
const unreadCountListeners = new Set<UnreadCountListener>()
let lastUnreadCount = 0

export function subscribeIncomingMessageAlerts(
  listener: AlertListener,
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function publishIncomingMessageAlerts(
  alerts: IncomingMessageAlert[],
): void {
  if (!alerts.length) return
  for (const listener of listeners) {
    listener(alerts)
  }
}

/** Current unread (`is_new`) count for the session owner (last successful poll). */
export function getIncomingMessageUnreadCount(): number {
  return lastUnreadCount
}

export function subscribeIncomingMessageUnreadCount(
  listener: UnreadCountListener,
): () => void {
  unreadCountListeners.add(listener)
  listener(lastUnreadCount)
  return () => {
    unreadCountListeners.delete(listener)
  }
}

export function publishIncomingMessageUnreadCount(count: number): void {
  const next = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0
  lastUnreadCount = next
  for (const listener of unreadCountListeners) {
    listener(next)
  }
}

export type IncomingMessageAlertFetchResult = {
  nodes: Record<string, unknown>[]
  totalCount: number
}

export function incomingMessageRecordPath(id: string): string {
  return `/object/${INCOMING_MESSAGE_ENTITY}/${encodeURIComponent(id)}`
}

export function incomingMessageUnreadListPath(): string {
  return `/object/${INCOMING_MESSAGE_ENTITY}/view/${INCOMING_MESSAGE_UNREAD_VIEW_ID}`
}

function asTrimmedString(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function relationLabel(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
  const row = value as Record<string, unknown>
  return (
    asTrimmedString(row.name) ||
    asTrimmedString(row.label) ||
    asTrimmedString(row.email) ||
    [asTrimmedString(row.first_name), asTrimmedString(row.last_name)]
      .filter(Boolean)
      .join(' ')
  )
}

function rowCreatedAtMs(row: Record<string, unknown>): number | null {
  const raw = row.date_created ?? row.created_at
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  const ms = Date.parse(String(raw))
  return Number.isFinite(ms) ? ms : null
}

/** Plain text truncated for toast detail (HTML stripped). */
export function truncateIncomingMessageBody(
  value: unknown,
  maxChars: number = INCOMING_MESSAGE_ALERT_BODY_PREVIEW_CHARS,
): string {
  const plain = plainTextFromHtml(value).replace(/\s+/g, ' ').trim()
  if (!plain) return ''
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.floor(maxChars) : 100
  if (plain.length <= limit) return plain
  return `${plain.slice(0, Math.max(0, limit - 1)).trimEnd()}…`
}

/** Map a list row into a toast payload (null when id is missing). */
export function extractIncomingMessageAlert(
  row: Record<string, unknown> | null | undefined,
): IncomingMessageAlert | null {
  if (!row || typeof row !== 'object') return null
  const id = asTrimmedString(row.id)
  if (!id) return null
  const subject = asTrimmedString(row.subject)
  const bodyPreview = truncateIncomingMessageBody(row.body)
  const fromLabel =
    relationLabel(row.from_user) ||
    asTrimmedString(row.from_email) ||
    ''
  return { id, subject, bodyPreview, fromLabel }
}

/** Ids present in `ids` that are not yet in `seen` (stable order). */
export function diffNewIncomingMessageIds(
  seen: ReadonlySet<string>,
  ids: readonly string[],
): string[] {
  const out: string[] = []
  for (const id of ids) {
    const trimmed = id.trim()
    if (!trimmed || seen.has(trimmed)) continue
    out.push(trimmed)
  }
  return out
}

export function seenStorageKeyForUser(userId: string): string {
  const id = userId.trim() || 'anonymous'
  return `${INCOMING_MESSAGE_ALERT_SEEN_KEY}:${id}`
}

export function readSeenIncomingMessageIds(
  storage: Storage | null | undefined = defaultStorage(),
  key: string = INCOMING_MESSAGE_ALERT_SEEN_KEY,
): Set<string> {
  if (!storage) return new Set()
  try {
    const raw = storage.getItem(key)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return new Set()
    return new Set(
      parsed
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter(Boolean),
    )
  } catch {
    return new Set()
  }
}

export function writeSeenIncomingMessageIds(
  ids: Iterable<string>,
  storage: Storage | null | undefined = defaultStorage(),
  key: string = INCOMING_MESSAGE_ALERT_SEEN_KEY,
): void {
  if (!storage) return
  const list = [...new Set([...ids].map((id) => id.trim()).filter(Boolean))]
  const capped =
    list.length > SEEN_IDS_CAP ? list.slice(list.length - SEEN_IDS_CAP) : list
  try {
    storage.setItem(key, JSON.stringify(capped))
  } catch {
    // Quota / private mode — ignore; in-memory still works for this tab.
  }
}

function defaultStorage(): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/**
 * Inbox owner for toasts + badge: View-as-role sample user when previewing,
 * otherwise the logged-in user. Matches the persona whose Unread list you see.
 */
export async function resolveIncomingMessageInboxOwnerId(): Promise<string | null> {
  const ownerId = (await currentUserId())?.trim()
  if (!ownerId) return null
  // Default-role preview with no sample user — do not query a sentinel id.
  if (ownerId.startsWith('__')) return null
  return ownerId
}

/**
 * `null` = not ready (skip seeding / leave badge unchanged).
 * `{ nodes, totalCount }` with empty nodes = authoritative empty inbox.
 */
export async function fetchUnreadIncomingMessagesForAlerts(): Promise<IncomingMessageAlertFetchResult | null> {
  if (!canUseRecordsGraphQL()) return null
  if (canUseBffAuth() && !readAuthSession()) return null

  await ensureEntityPermissions()
  if (!canReadEntity(INCOMING_MESSAGE_ENTITY)) {
    return { nodes: [], totalCount: 0 }
  }

  const ownerId = await resolveIncomingMessageInboxOwnerId()
  if (!ownerId) return null

  try {
    const page = await fetchRecordsFromGraphQL({
      entity: INCOMING_MESSAGE_ENTITY,
      filter: {
        _and: [
          { is_new: { _eq: true } },
          { owner_id: { _eq: ownerId } },
        ],
      },
      fields: [
        'id',
        'name',
        'subject',
        'body',
        'from_email',
        'from_user',
        'is_new',
        'date_created',
      ],
      sort: ['-date_created'],
      limit: FETCH_LIMIT,
      // Use real session credentials so View-as-role still loads the sample
      // user's inbox rows; owner filter scopes toasts/badge to that inbox.
      skipRolePreview: true,
    })
    const totalCount =
      typeof page.totalCount === 'number' && Number.isFinite(page.totalCount)
        ? Math.max(0, Math.floor(page.totalCount))
        : page.nodes.length
    return { nodes: page.nodes, totalCount }
  } catch {
    return null
  }
}

/**
 * Compare fetched unread rows against the session seen-set.
 * First successful load seeds older rows; rows created within the grace
 * window still alert (covers delayed auth / first poll after a send).
 */
export function processIncomingMessageAlertPoll(
  rows: Record<string, unknown>[],
  options: {
    seen: Set<string>
    seeded: boolean
    /** Page / poller start (ms). Seed cutoff is this minus seedGraceMs. */
    sessionStartedAtMs?: number
    seedGraceMs?: number
  },
): { alerts: IncomingMessageAlert[]; seeded: boolean } {
  const alertsById = new Map<string, IncomingMessageAlert>()
  const createdById = new Map<string, number | null>()
  for (const row of rows) {
    const alert = extractIncomingMessageAlert(row)
    if (!alert) continue
    alertsById.set(alert.id, alert)
    createdById.set(alert.id, rowCreatedAtMs(row))
  }
  const ids = [...alertsById.keys()]
  const sessionStartedAtMs =
    options.sessionStartedAtMs ?? Date.now()
  const graceMs = options.seedGraceMs ?? INCOMING_MESSAGE_ALERT_SEED_GRACE_MS

  if (!options.seeded) {
    const cutoff = sessionStartedAtMs - graceMs
    for (const id of ids) {
      const created = createdById.get(id)
      // Missing timestamp → treat as baseline (no toast storm).
      if (created == null || created < cutoff) {
        options.seen.add(id)
      }
    }
    options.seeded = true
  }

  const freshIds = diffNewIncomingMessageIds(options.seen, ids)
  for (const id of ids) options.seen.add(id)
  const alerts = freshIds
    .map((id) => alertsById.get(id))
    .filter((entry): entry is IncomingMessageAlert => Boolean(entry))
  return { alerts, seeded: true }
}

export interface IncomingMessageAlertPoller {
  start: () => void
  stop: () => void
  pollNow: () => Promise<void>
}

export function createIncomingMessageAlertPoller(options?: {
  intervalMs?: number
  fetchRows?: () => Promise<IncomingMessageAlertFetchResult | null>
  storage?: Storage | null
  isPaused?: () => boolean
  resolveOwnerId?: () => Promise<string | null>
  sessionStartedAtMs?: number
}): IncomingMessageAlertPoller {
  const intervalMs = options?.intervalMs ?? INCOMING_MESSAGE_ALERT_POLL_MS
  const fetchRows =
    options?.fetchRows ?? fetchUnreadIncomingMessagesForAlerts
  const storage =
    options?.storage === undefined ? defaultStorage() : options.storage
  const isPaused =
    options?.isPaused ??
    (() => typeof document !== 'undefined' && document.hidden)
  const resolveOwnerId =
    options?.resolveOwnerId ?? resolveIncomingMessageInboxOwnerId
  const sessionStartedAtMs =
    options?.sessionStartedAtMs ??
    (typeof performance !== 'undefined' &&
    Number.isFinite(performance.timeOrigin)
      ? performance.timeOrigin
      : Date.now())

  let seen = new Set<string>()
  let storageKey = INCOMING_MESSAGE_ALERT_SEEN_KEY
  let seeded = false
  let timer: ReturnType<typeof setInterval> | null = null
  let inFlight = false
  let stopped = true

  async function ensureSeenScope(): Promise<void> {
    const ownerId = await resolveOwnerId()
    const nextKey = seenStorageKeyForUser(ownerId || 'anonymous')
    if (nextKey === storageKey && (seen.size > 0 || seeded)) return
    storageKey = nextKey
    seen = readSeenIncomingMessageIds(storage, storageKey)
    // Always run the sessionStartedAt seed pass once per poller instance so
    // a slow first fetch still toasts rows created after this page load.
    seeded = false
  }

  async function pollNow(): Promise<void> {
    if (stopped || inFlight) return
    if (isPaused()) return
    inFlight = true
    try {
      await ensureSeenScope()
      const page = await fetchRows()
      // Auth / permissions / network not ready — do not seed yet.
      if (page == null) return
      publishIncomingMessageUnreadCount(page.totalCount)
      const result = processIncomingMessageAlertPoll(page.nodes, {
        seen,
        seeded,
        sessionStartedAtMs,
      })
      seeded = result.seeded
      writeSeenIncomingMessageIds(seen, storage, storageKey)
      if (result.alerts.length) {
        publishIncomingMessageAlerts(result.alerts)
      }
    } catch {
      // Stay quiet; next interval retries.
    } finally {
      inFlight = false
    }
  }

  function onVisibility(): void {
    if (typeof document === 'undefined') return
    if (!document.hidden) void pollNow()
  }

  function start(): void {
    if (!stopped) return
    stopped = false
    void pollNow()
    timer = setInterval(() => {
      void pollNow()
    }, intervalMs)
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
  }

  function stop(): void {
    stopped = true
    if (timer) {
      clearInterval(timer)
      timer = null
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }

  return { start, stop, pollNow }
}
