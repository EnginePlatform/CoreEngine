/**
 * Fill missing keys on create from registry field `options.default`.
 * Promoted-column inserts bind every column; without this, absent booleans
 * become explicit NULL and UI defaults never stick.
 *
 * Special tokens (same as record automations): `$NOW`, `$NULL`.
 */
import { loadEntityFieldMeta } from './fieldMeta.js'

const SKIP_DEFAULT_FIELDS = new Set([
  'id',
  'name',
  'user_created',
  'user_updated',
  'owner_id',
  'date_created',
  'date_updated',
  'is_deleted',
])

function hasOwn(data: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(data, key)
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function formatLocalTime(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
}

/** Resolve `$NOW` / `$NULL` for Setup field defaults. */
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
      .toUpperCase()
    if (type === 'DATE') return formatLocalDate(now)
    if (type === 'TIME') return formatLocalTime(now)
    // DATETIME / TIMESTAMP / other: ISO (matches automation setFields).
    return now.toISOString()
  }

  return value
}

export async function applyFieldDefaultsOnCreate(
  entityApiName: string,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const fields = await loadEntityFieldMeta(entityApiName)
  let next: Record<string, unknown> | null = null

  for (const field of fields) {
    if (SKIP_DEFAULT_FIELDS.has(field.apiName)) continue
    if (hasOwn(data, field.apiName) || (next && hasOwn(next, field.apiName))) {
      continue
    }
    if (!Object.prototype.hasOwnProperty.call(field.options, 'default')) continue
    const value = field.options.default
    if (value === undefined) continue
    if (!next) next = { ...data }
    next[field.apiName] = resolveFieldDefaultToken(value, field.fieldType)
  }

  return next ?? data
}
