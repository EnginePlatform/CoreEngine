import { bridgeReadItems } from '@/core/graphql/itemsBridge'
import { extractRelationFieldId, scalarId } from '@/modules/entities/utils/recordDisplay'

/** Match `DOC_LIST_REPORT_MAX_RECORDS` without importing DocEngine modules. */
const LIST_DOCUMENT_UNIQUE_BY_MAX_RECORDS = 200

/** Distinct key for uniqueByField: M2O id, or scalar string. Empty → null. */
export function uniqueByFieldKey(value: unknown): string | null {
  if (value == null || value === '') return null
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value === 0) return null
    return String(value)
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed || null
  }
  if (typeof value === 'object') {
    const relationId = extractRelationFieldId(value)
    if (relationId == null) return null
    const asString = String(relationId).trim()
    return asString && asString !== '0' ? asString : null
  }
  return null
}

/**
 * Keep the first record id per distinct `uniqueByField` value (order preserved).
 * Rows with empty field values are dropped. No-op when field is blank.
 */
export async function uniqueListDocumentRecordIds(
  collection: string,
  recordIds: string[],
  uniqueByField: string | null | undefined,
  options?: { primaryKey?: string },
): Promise<string[]> {
  const field = uniqueByField?.trim() || ''
  if (!field || recordIds.length === 0) return recordIds

  const primaryKey = options?.primaryKey?.trim() || 'id'
  const capped = recordIds.slice(0, LIST_DOCUMENT_UNIQUE_BY_MAX_RECORDS)
  const rows = await bridgeReadItems(collection, {
    filter: { [primaryKey]: { _in: capped } },
    fields: [primaryKey, field],
    limit: capped.length,
  })

  const valueById = new Map<string, unknown>()
  for (const row of rows) {
    const id = scalarId(row[primaryKey])
    if (id == null) continue
    valueById.set(String(id), row[field])
  }

  const seen = new Set<string>()
  const uniqueIds: string[] = []
  for (const id of capped) {
    const key = uniqueByFieldKey(valueById.get(id))
    if (!key || seen.has(key)) continue
    seen.add(key)
    uniqueIds.push(id)
  }
  return uniqueIds
}
