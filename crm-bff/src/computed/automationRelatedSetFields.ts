/**
 * Related-path automation setFields (`item.test_status_id`).
 * Parent writes stay on the current record; dotted keys patch the M2O target.
 */
import { loadM2ORelations } from '../adapters/records/relations.js'
import { resolveRecordsStore } from '../adapters/records/registry.js'

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export interface AutomationRelatedWrite {
  relatedEntity: string
  relatedId: string
  patch: Record<string, unknown>
}

export function parseRelatedSetFieldPath(
  field: string,
): { root: string; leaf: string } | null {
  const trimmed = field.trim()
  const dot = trimmed.indexOf('.')
  if (dot <= 0 || dot === trimmed.length - 1) return null
  const root = trimmed.slice(0, dot).trim()
  const leaf = trimmed.slice(dot + 1).trim()
  if (!root || !leaf || leaf.includes('.')) return null
  return { root, leaf }
}

export function relationRecordId(value: unknown): string | null {
  if (value == null) return null
  if (typeof value === 'string' || typeof value === 'number') {
    const id = String(value).trim()
    return id || null
  }
  if (typeof value === 'object' && value && 'id' in value) {
    const id = (value as { id?: unknown }).id
    return id == null ? null : String(id).trim() || null
  }
  return null
}

export function looksLikeRecordId(value: string): boolean {
  return UUID_RE.test(value.trim())
}

function labelEquals(row: Record<string, unknown>, needle: string): boolean {
  const want = needle.trim().toLowerCase()
  if (!want) return false
  for (const key of ['code', 'name', 'description', 'id']) {
    const raw = row[key]
    if (raw == null) continue
    if (String(raw).trim().toLowerCase() === want) return true
  }
  return false
}

/** Resolve a lookup write: UUID stays, otherwise match code / name / description. */
export async function resolveLookupWriteValue(
  relatedEntity: string,
  value: unknown,
): Promise<unknown> {
  if (value == null) return null
  if (typeof value === 'object') {
    return relationRecordId(value) ?? value
  }
  const raw = String(value).trim()
  if (!raw) return value
  if (looksLikeRecordId(raw)) return raw

  const store = await resolveRecordsStore(relatedEntity)
  try {
    const byId = await store.findOne(relatedEntity, raw, ['id'])
    const id = relationRecordId(byId?.id)
    if (id) return id
  } catch {
    // Not a record id — fall through to label search.
  }

  const page = await store.findMany(relatedEntity, {
    search: raw,
    fields: ['id', 'code', 'name', 'description'],
    limit: 25,
    offset: 0,
  })
  const match = page.nodes.find((row) => labelEquals(row, raw))
  const id = match ? relationRecordId(match.id) : null
  if (!id) {
    throw new Error(
      `No ${relatedEntity} record matches “${raw}” for automation setFields`,
    )
  }
  return id
}

export async function collectRelatedSetFieldWrite(options: {
  entityApiName: string
  field: string
  value: unknown
  merged: Record<string, unknown>
}): Promise<AutomationRelatedWrite | null> {
  const path = parseRelatedSetFieldPath(options.field)
  if (!path) return null

  const relations = await loadM2ORelations(options.entityApiName)
  const relation = relations.find((rel) => rel.fieldApiName === path.root)
  if (!relation?.relatedEntityApiName) return null

  const relatedId = relationRecordId(options.merged[path.root])
  if (!relatedId) return null

  let value = options.value
  const relatedM2O = await loadM2ORelations(relation.relatedEntityApiName)
  const leafRelation = relatedM2O.find((rel) => rel.fieldApiName === path.leaf)
  if (leafRelation?.relatedEntityApiName && value != null && value !== '') {
    value = await resolveLookupWriteValue(leafRelation.relatedEntityApiName, value)
  }

  return {
    relatedEntity: relation.relatedEntityApiName,
    relatedId,
    patch: { [path.leaf]: value },
  }
}

export function mergeRelatedWrites(
  writes: AutomationRelatedWrite[],
): AutomationRelatedWrite[] {
  const byKey = new Map<string, AutomationRelatedWrite>()
  for (const write of writes) {
    const key = `${write.relatedEntity}:${write.relatedId}`
    const existing = byKey.get(key)
    if (!existing) {
      byKey.set(key, {
        relatedEntity: write.relatedEntity,
        relatedId: write.relatedId,
        patch: { ...write.patch },
      })
      continue
    }
    existing.patch = { ...existing.patch, ...write.patch }
  }
  return Array.from(byKey.values())
}
