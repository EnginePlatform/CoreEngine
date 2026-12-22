import type { DataTableSortConfig, DataTableSortLevel } from '@/interfaces/entities'

/** Primary sort plus then-by keys. */
export const MAX_DATA_TABLE_SORT_LEVELS = 3

function sortFieldTokens(field: string): string[] {
  return field
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
}

export function normalizeDataTableSort(
  sort: DataTableSortConfig | null | undefined,
): DataTableSortConfig | null {
  const field = typeof sort?.field === 'string' ? sort.field.trim() : ''
  if (!field) return null

  const order = sort?.order === -1 ? -1 : 1
  const seen = new Set(sortFieldTokens(field))
  const then: DataTableSortLevel[] = []

  if (Array.isArray(sort?.then)) {
    for (const level of sort.then) {
      const thenField = typeof level?.field === 'string' ? level.field.trim() : ''
      if (!thenField || seen.has(thenField)) continue
      seen.add(thenField)
      then.push({ field: thenField, order: level.order === -1 ? -1 : 1 })
      if (then.length >= MAX_DATA_TABLE_SORT_LEVELS - 1) break
    }
  }

  return then.length ? { field, order, then } : { field, order }
}

export function dataTableSortLevels(
  sort: DataTableSortConfig | null | undefined,
): DataTableSortLevel[] {
  const normalized = normalizeDataTableSort(sort)
  if (!normalized) return []
  return [
    { field: normalized.field, order: normalized.order },
    ...(normalized.then ?? []),
  ]
}

export function omitDataTableSortField(
  sort: DataTableSortConfig | null | undefined,
  field: string,
): DataTableSortConfig | null {
  const target = field.trim()
  if (!target) return normalizeDataTableSort(sort)

  const levels = dataTableSortLevels(sort).filter((level) => level.field !== target)
  if (levels.length === 0) return null

  const [primary, ...then] = levels
  return then.length
    ? { field: primary.field, order: primary.order, then }
    : { field: primary.field, order: primary.order }
}

export function formatDataTableSortFields(
  sort: DataTableSortConfig | null | undefined,
): string {
  return dataTableSortLevels(sort)
    .map((level) => level.field)
    .join(', ')
}
