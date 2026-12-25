const STORAGE_PREFIX = 'coreengine.batchInsert.sourceColumnWidths.'
const MIN_COLUMN_WIDTH_PX = 40

export type RelatedTransferSourceColumnWidthState = {
  widths: Record<string, number>
  tableWidth?: number
}

export function relatedTransferSourceColumnWidthStorageKey(
  sourceCollection: string,
  targetCollection: string,
): string {
  const source = sourceCollection.trim()
  if (!source) return ''
  const target = targetCollection.trim() || '_'
  return `${STORAGE_PREFIX}${source}:${target}`
}

export function normalizeRelatedTransferSourceColumnWidths(
  value: unknown,
): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const next: Record<string, number> = {}
  for (const [field, width] of Object.entries(value as Record<string, unknown>)) {
    const px = parseColumnWidthPx(width)
    if (!field.trim() || px === null) continue
    next[field] = px
  }
  return next
}

export function loadRelatedTransferSourceColumnWidths(
  storageKey: string,
): RelatedTransferSourceColumnWidthState {
  if (!storageKey || typeof localStorage === 'undefined') {
    return { widths: {} }
  }
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return { widths: {} }
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { widths: {} }
    }
    const record = parsed as Record<string, unknown>
    const widthSource =
      record.widths && typeof record.widths === 'object' && !Array.isArray(record.widths)
        ? record.widths
        : record
    const widths = normalizeRelatedTransferSourceColumnWidths(widthSource)
    const tableWidth = parseColumnWidthPx(record.tableWidth) ?? undefined
    return tableWidth ? { widths, tableWidth } : { widths }
  } catch {
    return { widths: {} }
  }
}

export function saveRelatedTransferSourceColumnWidths(
  storageKey: string,
  state: RelatedTransferSourceColumnWidthState,
): void {
  if (!storageKey || typeof localStorage === 'undefined') return
  try {
    const widths = normalizeRelatedTransferSourceColumnWidths(state.widths)
    const payload: RelatedTransferSourceColumnWidthState = { widths }
    const tableWidth = parseColumnWidthPx(state.tableWidth)
    if (tableWidth) payload.tableWidth = tableWidth
    localStorage.setItem(storageKey, JSON.stringify(payload))
  } catch {
    // Ignore quota / private-mode failures.
  }
}

function parseColumnWidthPx(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= MIN_COLUMN_WIDTH_PX) {
    return Math.round(value)
  }
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value)
    if (Number.isFinite(parsed) && parsed >= MIN_COLUMN_WIDTH_PX) {
      return Math.round(parsed)
    }
  }
  return null
}
