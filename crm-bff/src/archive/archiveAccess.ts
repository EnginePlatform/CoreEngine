/**
 * Owner RLS + field-tier redaction for ArchiveEngine history payloads.
 * Cold packages freeze parent/party/related/child rows, files, and DocEngine values.
 */
import { findOneRecord } from '../adapters/recordsAdapter.js'
import type { MeUser } from '../adapters/usersAdapter.js'
import { query } from '../db/pool.js'
import { assertFileReadable } from '../files/fileAccess.js'
import {
  readArchiveConfig,
  type EntityArchiveConfig,
} from '../schema/archiveConfig.js'
import { resolveFieldAccess, redactRecord } from '../services/fieldSecurity.js'
import { assertMeEntityPermission } from '../services/rolePermissions.js'
import { assertOwnerAccessIfNeeded } from '../services/rowLevelSecurity.js'

export const ARCHIVE_LIST_DEFAULT_LIMIT = 50
export const ARCHIVE_LIST_MAX_LIMIT = 200
export const ARCHIVE_FETCH_TIMEOUT_MS = 15_000

export function clampArchiveLimit(raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n)) return ARCHIVE_LIST_DEFAULT_LIMIT
  return Math.min(Math.max(Math.trunc(n), 1), ARCHIVE_LIST_MAX_LIMIT)
}

export async function loadEntityArchiveConfig(
  entityApiName: string,
): Promise<EntityArchiveConfig | null> {
  const entity = String(entityApiName || '').trim().toLowerCase()
  if (!entity) return null
  const rows = await query<{ backend_config: unknown }>(
    `SELECT backend_config
     FROM public.entities
     WHERE api_name = $1 AND deleted_at IS NULL
     LIMIT 1`,
    [entity],
  )
  const backend =
    rows[0]?.backend_config && typeof rows[0].backend_config === 'object'
      ? (rows[0].backend_config as Record<string, unknown>)
      : {}
  return readArchiveConfig(backend)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

function asRecordList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  return value
    .map((row) => asRecord(row))
    .filter((row): row is Record<string, unknown> => Boolean(row))
}

function parentRecordFromListItem(
  item: Record<string, unknown>,
): Record<string, unknown> {
  const frozen = asRecord(item.record) ?? {}
  const ownerId =
    item.ownerId ?? item.owner_id ?? frozen.owner_id ?? frozen.ownerId
  const locationId =
    item.locationId ??
    item.location_id ??
    item.regionId ??
    item.region_id ??
    frozen.location_id ??
    frozen.region_id
  return {
    ...frozen,
    id: item.recordId ?? frozen.id,
    owner_id: ownerId ?? frozen.owner_id ?? null,
    location_id: locationId ?? frozen.location_id ?? null,
  }
}

async function canReadEntity(me: MeUser, entityApiName: string): Promise<boolean> {
  try {
    await assertMeEntityPermission(me, entityApiName, 'read')
    return true
  } catch {
    return false
  }
}

async function redactEntityRecord(
  me: MeUser,
  entityApiName: string,
  record: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  return redactRecord(record, await resolveFieldAccess(me, entityApiName))
}

function frozenOwnerId(record: Record<string, unknown>): string | null {
  const raw = record.owner_id ?? record.ownerId ?? record.user_created
  if (raw == null) return null
  if (typeof raw === 'object' && raw && 'id' in raw) {
    const id = String((raw as { id: unknown }).id ?? '').trim()
    return id || null
  }
  const id = String(raw).trim()
  return id || null
}

async function readableOwnerRow(
  me: MeUser,
  entityApiName: string,
  record: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  if (!(await canReadEntity(me, entityApiName))) return null
  // Frozen includes often omit owner_id. Parent already passed owner RLS;
  // nested copies without an owner still get entity Read + field tiers.
  if (frozenOwnerId(record)) {
    try {
      await assertOwnerAccessIfNeeded(entityApiName, { me }, record, 'read')
    } catch {
      return null
    }
  }
  return redactEntityRecord(me, entityApiName, record)
}

async function redactDocValues(
  me: MeUser,
  parentEntity: string,
  values: unknown,
): Promise<unknown> {
  const rec = asRecord(values)
  if (!rec) return values
  const parentAccess = await resolveFieldAccess(me, parentEntity)
  const docAccess = await resolveFieldAccess(me, 'doc_value')
  let next = redactRecord(rec, parentAccess)
  next = redactRecord(next, docAccess)
  return next
}

function includeEntity(
  kind: string,
  archive: EntityArchiveConfig | null,
  fallback: string,
): string {
  const hit = archive?.includes.find((row) => row.kind === kind)
  return String(hit?.entity || hit?.source || fallback)
    .trim()
    .toLowerCase()
}

const LIST_ITEM_KEYS = [
  'entity',
  'recordId',
  'locationId',
  'clientId',
  'orderDate',
  'ownerId',
  'version',
  'archivedAt',
] as const

const DETAIL_ROOT_KEYS = ['entity', 'recordId', 'locationId', 'version'] as const

const FILE_META_KEYS = [
  'id',
  'file_id',
  'filename',
  'filename_download',
  'title',
  'type',
  'filesize',
  'parent_collection',
  'parent_record_id',
  'uploaded_by',
] as const

function pickKnownKeys(
  source: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    if (key in source) out[key] = source[key]
  }
  return out
}

function frozenFileId(row: Record<string, unknown>): string {
  const raw = row.id ?? row.file_id ?? row.fileId
  return raw == null ? '' : String(raw).trim()
}

function frozenFileParent(
  row: Record<string, unknown>,
): { collection: string; recordId: string } {
  return {
    collection: String(row.parent_collection ?? row.parentCollection ?? '')
      .trim()
      .toLowerCase(),
    recordId: String(row.parent_record_id ?? row.parentRecordId ?? '').trim(),
  }
}

function pickFileMeta(row: Record<string, unknown>): Record<string, unknown> {
  return pickKnownKeys(row, FILE_META_KEYS)
}

async function sanitizeArchiveFiles(
  me: MeUser,
  parentEntity: string,
  parentId: string,
  files: unknown,
): Promise<Record<string, unknown>[]> {
  const kept: Record<string, unknown>[] = []
  for (const row of asRecordList(files)) {
    const fileId = frozenFileId(row)
    if (fileId) {
      try {
        await assertFileReadable(me, fileId)
        kept.push(pickFileMeta(row))
        continue
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        // Live file still present but unreadable — drop it.
        if (!/not found/i.test(message)) continue
      }
    }
    // After hot purge the live file row is gone. Keep the frozen copy only
    // when it belonged to the archive parent that already passed owner RLS.
    const parent = frozenFileParent(row)
    if (
      parent.collection === parentEntity &&
      parent.recordId &&
      parent.recordId === parentId
    ) {
      kept.push(pickFileMeta(row))
    }
  }
  return kept
}

export async function filterArchiveListBody(
  me: MeUser,
  entityApiName: string,
  body: unknown,
): Promise<unknown> {
  const root = asRecord(body)
  if (!root) return body
  const records = Array.isArray(root.records) ? root.records : null
  if (!records) {
    const nextRoot: Record<string, unknown> = { records: [] }
    if ('limit' in root) nextRoot.limit = root.limit
    return nextRoot
  }

  const kept: Record<string, unknown>[] = []
  for (const raw of records) {
    const item = asRecord(raw)
    if (!item) continue
    const parent = parentRecordFromListItem(item)
    try {
      await assertOwnerAccessIfNeeded(entityApiName, { me }, parent, 'read')
    } catch {
      continue
    }
    const redacted = await redactEntityRecord(me, entityApiName, parent)
    const next = pickKnownKeys(item, LIST_ITEM_KEYS)
    next.ownerId = redacted.owner_id ?? item.ownerId ?? null
    next.record = redacted
    if (next.recordId == null && parent.id != null) next.recordId = parent.id
    kept.push(next)
  }
  const nextRoot: Record<string, unknown> = { records: kept }
  if ('limit' in root) nextRoot.limit = root.limit
  return nextRoot
}

export async function sanitizeArchiveDetailBody(
  me: MeUser,
  entityApiName: string,
  body: unknown,
): Promise<{ ok: true; body: unknown } | { ok: false; status: number; error: string }> {
  const root = asRecord(body)
  if (!root) {
    return { ok: false, status: 502, error: 'Invalid archive payload' }
  }
  const payload = asRecord(root.payload) ?? {}
  const frozen = asRecord(payload.record) ?? {}
  const parent: Record<string, unknown> = {
    ...frozen,
    id: root.recordId ?? frozen.id,
    owner_id: frozen.owner_id ?? root.ownerId ?? root.owner_id ?? null,
    location_id:
      root.locationId ??
      root.location_id ??
      root.regionId ??
      frozen.location_id ??
      frozen.region_id ??
      null,
  }

  try {
    await assertOwnerAccessIfNeeded(entityApiName, { me }, parent, 'read')
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Permission denied'
    return { ok: false, status: 403, error: message }
  }

  const archive = await loadEntityArchiveConfig(entityApiName)
  const nextPayload: Record<string, unknown> = {}
  nextPayload.record = await redactEntityRecord(
    me,
    entityApiName,
    asRecord(payload.record) ?? parent,
  )

  const party = asRecord(payload.party)
  if (party) {
    const partyEntity = includeEntity('party', archive, 'account')
    const partyId = party.id == null ? '' : String(party.id).trim()
    let visible: Record<string, unknown> | null = null
    if (partyId) {
      try {
        await findOneRecord(partyEntity, partyId, ['id'], { me })
        visible = await redactEntityRecord(me, partyEntity, party)
      } catch {
        visible = await readableOwnerRow(me, partyEntity, party)
      }
    } else {
      visible = await readableOwnerRow(me, partyEntity, party)
    }
    nextPayload.party = visible
  }

  const childEntity = includeEntity('children', archive, '')
  if (Array.isArray(payload.items)) {
    const items: Record<string, unknown>[] = []
    if (childEntity && (await canReadEntity(me, childEntity))) {
      for (const row of asRecordList(payload.items)) {
        const visible = await readableOwnerRow(me, childEntity, row)
        if (visible) items.push(visible)
      }
    }
    nextPayload.items = items
  }

  if (Array.isArray(payload.related)) {
    const relatedEntity = includeEntity('related', archive, '')
    const related: Record<string, unknown>[] = []
    if (relatedEntity && (await canReadEntity(me, relatedEntity))) {
      for (const row of asRecordList(payload.related)) {
        const visible = await readableOwnerRow(me, relatedEntity, row)
        if (visible) related.push(visible)
      }
    }
    nextPayload.related = related
  }

  if (Array.isArray(payload.documents)) {
    const docs: Record<string, unknown>[] = []
    const canReadDocs = await canReadEntity(me, 'doc_value')
    if (canReadDocs) {
      for (const row of asRecordList(payload.documents)) {
        const copy = { ...row }
        if ('values' in copy) {
          copy.values = await redactDocValues(me, entityApiName, copy.values)
        }
        docs.push(await redactEntityRecord(me, 'doc_value', copy))
      }
    }
    nextPayload.documents = docs
  }

  if (Array.isArray(payload.files)) {
    const parentId = String(root.recordId ?? parent.id ?? '').trim()
    nextPayload.files = await sanitizeArchiveFiles(
      me,
      entityApiName,
      parentId,
      payload.files,
    )
  }

  const nextRoot = pickKnownKeys(root, DETAIL_ROOT_KEYS)
  if (nextRoot.recordId == null && parent.id != null) {
    nextRoot.recordId = parent.id
  }
  nextRoot.payload = nextPayload
  return { ok: true, body: nextRoot }
}
