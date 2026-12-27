import { query } from '../db/pool.js'
import { loadReverseM2OChildren } from '../adapters/records/relations.js'

const DISPLAY_LABEL_KEYS = [
  '__coreEngineDisplayLabel',
  '__helixDisplayLabel',
] as const

const LOCALE_SORT: Intl.CollatorOptions = { sensitivity: 'base', numeric: true }
const MAX_SORT_LEVELS = 3

export interface RelatedListOrderLevel {
  field: string
  order: 1 | -1
}

export interface RelatedListOrder {
  levels: RelatedListOrderLevel[]
}

const orderCache = new Map<string, RelatedListOrder | null>()

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function relationKey(childCollection: string, fkField: string): string {
  return `${childCollection}_${fkField}`
}

function readDisplayLabel(row: Record<string, unknown>): string | null {
  for (const key of DISPLAY_LABEL_KEYS) {
    const label = row[key]
    if (typeof label === 'string' && label.trim()) return label
  }
  return null
}

function nestedValue(row: Record<string, unknown>, field: string): unknown {
  const segments = field.split('.').map((part) => part.trim()).filter(Boolean)
  let current: unknown = row
  for (const segment of segments) {
    const record = asRecord(current)
    if (!record) return undefined
    current = record[segment]
  }
  return current
}

function numericValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || !/^-?\d+(\.\d+)?$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

export function relatedListSortKey(value: unknown): string | number {
  if (value == null || value === '') return ''
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value instanceof Date) return value.getTime()

  const record = asRecord(value)
  if (record) {
    const label =
      readDisplayLabel(record) ??
      record.name ??
      record.title ??
      record.label ??
      record.description
    if (label != null && label !== '') return String(label).toLowerCase()
    if (record.id != null && record.id !== '') return String(record.id).toLowerCase()
    return ''
  }

  const numeric = numericValue(value)
  if (numeric != null) return numeric
  return String(value).toLowerCase()
}

function compareSortKeys(
  left: string | number,
  right: string | number,
  order: 1 | -1,
): number {
  if (left === '' && right === '') return 0
  if (left === '') return 1
  if (right === '') return -1

  if (typeof left === 'number' && typeof right === 'number') {
    if (left < right) return -1 * order
    if (left > right) return 1 * order
    return 0
  }

  const cmp = String(left).localeCompare(String(right), undefined, LOCALE_SORT)
  return cmp * order
}

function fieldTokens(field: string): string[] {
  return field
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
}

function sortLevelsFromConfig(sort: unknown): RelatedListOrderLevel[] {
  const record = asRecord(sort)
  const field = typeof record?.field === 'string' ? record.field.trim() : ''
  if (!field) return []
  const levels: RelatedListOrderLevel[] = [
    { field, order: record?.order === -1 ? -1 : 1 },
  ]
  const seen = new Set(fieldTokens(field))
  if (Array.isArray(record?.then)) {
    for (const entry of record.then) {
      const thenRecord = asRecord(entry)
      const thenField =
        typeof thenRecord?.field === 'string' ? thenRecord.field.trim() : ''
      if (!thenField || seen.has(thenField)) continue
      seen.add(thenField)
      levels.push({ field: thenField, order: thenRecord?.order === -1 ? -1 : 1 })
      if (levels.length >= MAX_SORT_LEVELS) break
    }
  }
  return levels
}

export function relatedListOrderFromSettings(settings: unknown): RelatedListOrder | null {
  const record = asRecord(settings)
  if (!record) return null
  const levels: RelatedListOrderLevel[] = []
  const seen = new Set<string>()
  const push = (field: string | null | undefined, order: 1 | -1) => {
    const key = String(field ?? '').trim()
    if (!key || seen.has(key)) return
    seen.add(key)
    levels.push({ field: key, order })
  }

  const groupBy = asRecord(record.groupBy)
  push(typeof groupBy?.field === 'string' ? groupBy.field : null, 1)
  for (const level of sortLevelsFromConfig(record.sort)) {
    push(level.field, level.order)
  }
  return levels.length ? { levels } : null
}

export function sortRowsByRelatedListOrder<T>(
  rows: T[],
  order: RelatedListOrder | null,
): T[] {
  if (!order?.levels.length || rows.length < 2) return rows
  return [...rows].sort((left, right) => {
    const leftRow = asRecord(left) ?? {}
    const rightRow = asRecord(right) ?? {}
    for (const level of order.levels) {
      for (const token of fieldTokens(level.field)) {
        const cmp = compareSortKeys(
          relatedListSortKey(nestedValue(leftRow, token)),
          relatedListSortKey(nestedValue(rightRow, token)),
          level.order,
        )
        if (cmp !== 0) return cmp
      }
    }
    return 0
  })
}

function walkLayoutForRelatedOrder(
  value: unknown,
  relatedCollection: string,
  found: RelatedListOrder[],
): void {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const entry of value) walkLayoutForRelatedOrder(entry, relatedCollection, found)
    return
  }
  const record = value as Record<string, unknown>
  const component = String(record.component ?? '')
  const related = String(record.relatedCollection ?? '').trim()
  if (
    (component === 'DataTable' || record.dataTable) &&
    related.toLowerCase() === relatedCollection.toLowerCase()
  ) {
    const order = relatedListOrderFromSettings(record.dataTable)
    if (order) found.push(order)
  }
  for (const nested of Object.values(record)) {
    walkLayoutForRelatedOrder(nested, relatedCollection, found)
  }
}

export async function loadRelatedListOrder(
  parentCollection: string,
  relatedCollection: string,
): Promise<RelatedListOrder | null> {
  const parent = parentCollection.trim()
  const related = relatedCollection.trim()
  if (!parent || !related) return null
  const cacheKey = `${parent}::${related}`
  if (orderCache.has(cacheKey)) return orderCache.get(cacheKey) ?? null

  try {
    const rows = await query<{ payload: unknown }>(
      `SELECT payload
       FROM public.layout_settings
       WHERE entity_api_name = $1
       ORDER BY updated_at DESC NULLS LAST`,
      [parent],
    )
    const found: RelatedListOrder[] = []
    for (const row of rows) {
      walkLayoutForRelatedOrder(row.payload, related, found)
    }
    const order = found[0] ?? null
    orderCache.set(cacheKey, order)
    return order
  } catch {
    orderCache.set(cacheKey, null)
    return null
  }
}

export function clearRelatedListOrderCache(): void {
  orderCache.clear()
}

async function sortRecordRelatedArrays(
  collection: string,
  record: Record<string, unknown>,
): Promise<void> {
  const children = await loadReverseM2OChildren(collection)
  for (const child of children) {
    const key = relationKey(child.childEntityApiName, child.fkFieldApiName)
    const value = record[key]
    if (!Array.isArray(value) || value.length === 0) continue
    const rows = value.filter(
      (row): row is Record<string, unknown> => Boolean(asRecord(row)),
    )
    const order = await loadRelatedListOrder(collection, child.childEntityApiName)
    const sorted = sortRowsByRelatedListOrder(rows, order)
    record[key] = sorted
    for (const row of sorted) {
      await sortRecordRelatedArrays(child.childEntityApiName, row)
    }
  }
}

/** Reorder nested related arrays to match the parent related-list config. */
export async function sortPayloadByRelatedListOrder(
  collection: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    await sortRecordRelatedArrays(collection, payload)
  } catch {
    // Keep generate working when layout settings are unavailable.
  }
  return payload
}
