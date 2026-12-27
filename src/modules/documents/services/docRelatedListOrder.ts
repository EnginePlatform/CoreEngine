import { dataTableSortLevels } from '@/core/dataTableSort'
import { keysEqual } from '@/core/utils/object'
import type {
  DataTableGroupConfig,
  DataTableSettings,
  DataTableSortConfig,
} from '@/interfaces'
import { resolveRelatedListDataTableField } from '@/modules/config/utils/recordPageRelatedList'
import { listParentRelatedCollections } from '@/modules/entities/services/collectionSchema'

const DISPLAY_LABEL_KEYS = [
  '__coreEngineDisplayLabel',
  '__helixDisplayLabel',
] as const

const LOCALE_SORT: Intl.CollatorOptions = { sensitivity: 'base', numeric: true }

export interface RelatedListOrderLevel {
  field: string
  order: 1 | -1
}

export interface RelatedListOrder {
  levels: RelatedListOrderLevel[]
}

export interface RelatedFetchOrderTarget {
  relatedCollection: string
  fields: string[]
  nestedFetches: RelatedFetchOrderTarget[]
}

const orderCache = new Map<string, RelatedListOrder | null>()

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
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

/** Comparable cell value: M2O display label, finite number, else lowercase text. */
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

export function relatedListOrderFromSettings(
  settings: Pick<DataTableSettings, 'sort' | 'groupBy'> | null | undefined,
): RelatedListOrder | null {
  const levels: RelatedListOrderLevel[] = []
  const seen = new Set<string>()
  const push = (field: string | null | undefined, order: 1 | -1) => {
    const key = String(field ?? '').trim()
    if (!key || seen.has(key)) return
    seen.add(key)
    levels.push({ field: key, order })
  }

  const groupField = (settings?.groupBy as DataTableGroupConfig | null | undefined)
    ?.field
  push(groupField, 1)

  for (const level of dataTableSortLevels(
    settings?.sort as DataTableSortConfig | null | undefined,
  )) {
    push(level.field, level.order === -1 ? -1 : 1)
  }

  return levels.length ? { levels } : null
}

export function relatedListOrderFields(order: RelatedListOrder | null): string[] {
  if (!order) return []
  const fields: string[] = []
  const seen = new Set<string>()
  for (const level of order.levels) {
    for (const token of fieldTokens(level.field)) {
      const root = token.split('.')[0]?.trim()
      if (!root || seen.has(root)) continue
      seen.add(root)
      fields.push(root)
      if (token !== root && !seen.has(token)) {
        seen.add(token)
        fields.push(token)
      }
    }
  }
  return fields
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
    const field = await resolveRelatedListDataTableField(parent, related)
    const order = relatedListOrderFromSettings(field?.dataTable)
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

export async function enrichRelatedFetchesWithOrderFields(
  parentCollection: string,
  fetches: RelatedFetchOrderTarget[],
): Promise<void> {
  await Promise.all(
    fetches.map(async (fetch) => {
      const order = await loadRelatedListOrder(
        parentCollection,
        fetch.relatedCollection,
      )
      for (const field of relatedListOrderFields(order)) {
        if (!fetch.fields.some((existing) => keysEqual(existing, field))) {
          fetch.fields.push(field)
        }
      }
      if (fetch.nestedFetches.length > 0) {
        await enrichRelatedFetchesWithOrderFields(
          fetch.relatedCollection,
          fetch.nestedFetches,
        )
      }
    }),
  )
}

async function sortRecordRelatedArrays(
  collection: string,
  record: Record<string, unknown>,
): Promise<void> {
  const refs = await listParentRelatedCollections(collection)
  for (const ref of refs) {
    const value = record[ref.relationKey]
    if (!Array.isArray(value) || value.length === 0) continue
    const rows = value.filter(
      (row): row is Record<string, unknown> => Boolean(asRecord(row)),
    )
    const order = await loadRelatedListOrder(collection, ref.relatedCollection)
    const sorted = sortRowsByRelatedListOrder(rows, order)
    record[ref.relationKey] = sorted
    for (const child of sorted) {
      await sortRecordRelatedArrays(ref.relatedCollection, child)
    }
  }
}

/** Reorder nested related arrays to match the parent related-list config. */
export async function sortPayloadByRelatedListOrder(
  collection: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const records = payload.records
  if (Array.isArray(records)) {
    for (const entry of records) {
      const record = asRecord(entry)
      if (record) await sortRecordRelatedArrays(collection, record)
    }
    return payload
  }

  await sortRecordRelatedArrays(collection, payload)
  return payload
}
