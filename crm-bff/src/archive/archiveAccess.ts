/**
 * Owner RLS + field-tier redaction for ArchiveEngine history payloads.
 * Cold packages freeze parent/party/related/child rows, files, and DocEngine values.
 */
import { findOneRecord } from '../adapters/recordsAdapter.js'
import type { MeUser } from '../adapters/usersAdapter.js'
import { query } from '../db/pool.js'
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

export async function filterArchiveListBody(
  me: MeUser,
  entityApiName: string,
  body: unknown,
): Promise<unknown> {
  const root = asRecord(body)
  if (!root) return body
  const records = Array.isArray(root.records) ? root.records : null
  if (!records) return body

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
    kept.push({
      ...item,
      ownerId: redacted.owner_id ?? item.ownerId ?? null,
      record: redacted,
    })
  }
  return { ...root, records: kept }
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
  const nextPayload: Record<string, unknown> = { ...payload }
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

  return { ok: true, body: { ...root, payload: nextPayload } }
}
