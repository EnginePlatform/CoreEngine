import { humanizeFieldName } from '@/modules/entities/utils/recordDisplay'

/** Default Batch-insert source column header from a field path (`item.name` → `Item / Name`). */
export function defaultRelatedTransferSourceColumnHeader(field: string): string {
  return field
    .split('.')
    .filter(Boolean)
    .map((part) => humanizeFieldName(part))
    .join(' / ')
}

export function normalizeRelatedTransferSourceColumnHeaders(
  value: unknown,
): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const next: Record<string, string> = {}
  for (const [field, header] of Object.entries(value as Record<string, unknown>)) {
    if (!field.trim() || typeof header !== 'string') continue
    next[field] = header
  }
  return next
}

export function relatedTransferSourceColumnHeader(
  field: string,
  headers?: Record<string, string> | null,
  fallback?: string,
): string {
  const custom = lookupSourceColumnHeader(headers, field)
  if (custom) return custom
  const fallbackLabel = fallback?.trim()
  if (fallbackLabel) return fallbackLabel
  return defaultRelatedTransferSourceColumnHeader(field)
}

export function pruneRelatedTransferSourceColumnHeaders(
  headers: Record<string, string> | null | undefined,
  fields: string[],
): Record<string, string> {
  const next: Record<string, string> = {}
  for (const field of fields) {
    const custom = lookupRawSourceColumnHeader(headers, field)
    if (custom === undefined) continue
    next[field] = custom
  }
  return next
}

function lookupSourceColumnHeader(
  headers: Record<string, string> | null | undefined,
  field: string,
): string {
  return lookupRawSourceColumnHeader(headers, field)?.trim() ?? ''
}

function lookupRawSourceColumnHeader(
  headers: Record<string, string> | null | undefined,
  field: string,
): string | undefined {
  if (!headers) return undefined
  if (Object.prototype.hasOwnProperty.call(headers, field)) return headers[field]
  const match = Object.entries(headers).find(
    ([key]) => key.toLowerCase() === field.toLowerCase(),
  )
  return match?.[1]
}
