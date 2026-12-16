import { serializeDateFieldValue } from '@/core/dateFormatting'

/**
 * Resolve special tokens used in Setup → Field Default Value.
 * Mirrors BFF `applyFieldDefaults` / automation `$NOW` / `$NULL` behavior.
 */
export function resolveFieldDefaultToken(
  value: unknown,
  fieldType?: string | null,
): unknown {
  if (typeof value !== 'string') return value
  const trimmed = value.trim()
  if (!trimmed) return value

  if (trimmed === '$NULL' || trimmed === '{{$NULL}}') return null

  if (trimmed === '$NOW' || trimmed === '{{$NOW}}') {
    const now = new Date()
    const type = String(fieldType ?? '')
      .trim()
      .toLowerCase()
    if (type === 'date') return serializeDateFieldValue(now, 'date')
    if (type === 'time') return serializeDateFieldValue(now, 'time')
    // DATETIME registry maps to schema type `timestamp`; accept both.
    if (type === 'datetime' || type === 'timestamp') {
      return serializeDateFieldValue(now, 'timestamp')
    }
    // Untyped / non-date defaults: ISO now (same as create-record / automations).
    return now.toISOString()
  }

  return value
}
