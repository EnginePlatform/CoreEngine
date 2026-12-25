/**
 * Default collection lists to `is_active = true`.
 * Callers request inactive rows with an `is_active` filter, or all rows with
 * `includeInactive`. Identity lookups by `id` skip the default so related
 * labels and get-by-ids still resolve inactive records.
 */

export function filterMentionsField(filter: unknown, field: string): boolean {
  if (!filter || typeof filter !== 'object') return false
  if (Array.isArray(filter)) {
    return filter.some((entry) => filterMentionsField(entry, field))
  }
  for (const [key, value] of Object.entries(filter as Record<string, unknown>)) {
    if (key === field) return true
    if (key === '_and' || key === '_or' || key === '_not') {
      if (filterMentionsField(value, field)) return true
      continue
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      // Nested M2O objects are related rows, not this collection's envelope.
      continue
    }
  }
  return false
}

function idConstraintPinsRecords(value: unknown): boolean {
  if (value == null) return false
  if (typeof value !== 'object' || Array.isArray(value)) {
    return String(value).trim() !== ''
  }
  const ops = value as Record<string, unknown>
  if (ops._eq != null && String(ops._eq).trim() !== '') return true
  if (Array.isArray(ops._in) && ops._in.length > 0) return true
  return false
}

/** True when the filter selects specific primary keys (`id` `_eq` / `_in` / scalar). */
export function filterPinsRecordId(filter: unknown): boolean {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return false
  const obj = filter as Record<string, unknown>
  if ('id' in obj && idConstraintPinsRecords(obj.id)) return true
  if (Array.isArray(obj._and)) {
    return obj._and.some((child) => filterPinsRecordId(child))
  }
  return false
}

export function shouldApplyDefaultActiveFilter(options: {
  hasActive: boolean
  includeInactive?: boolean
  filter?: unknown
}): boolean {
  if (!options.hasActive) return false
  if (options.includeInactive === true) return false
  if (filterPinsRecordId(options.filter)) return false
  if (filterMentionsField(options.filter, 'is_active')) return false
  return true
}

function isFalseyBool(value: unknown): boolean {
  return value === false || value === 0 || value === '0' || value === 'false'
}

function isTruthyBool(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true'
}

/** `{ is_active: false }`, `_eq: false`, or `_neq: true` — inactive including null. */
export function isInactiveActiveConstraint(value: unknown): boolean {
  if (isFalseyBool(value)) return true
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const ops = value as Record<string, unknown>
  if ('_eq' in ops && isFalseyBool(ops._eq)) return true
  if ('_neq' in ops && isTruthyBool(ops._neq)) return true
  return false
}

/** Hasura where: inactive means false or null. */
export const HASURA_INACTIVE_ACTIVE_WHERE: Record<string, unknown> = {
  _or: [{ is_active: { _eq: false } }, { is_active: { _is_null: true } }],
}

/**
 * Rewrite `is_active = false` / `_neq true` into inactive-including-null.
 * Other `is_active` predicates are left unchanged.
 */
export function rewriteInactiveActiveFilter(filter: unknown): unknown {
  if (!filter || typeof filter !== 'object') return filter
  if (Array.isArray(filter)) {
    return filter.map((entry) => rewriteInactiveActiveFilter(entry))
  }
  const input = filter as Record<string, unknown>
  const out: Record<string, unknown> = {}
  const extras: Record<string, unknown>[] = []

  for (const [key, value] of Object.entries(input)) {
    if (key === '_and' || key === '_or') {
      out[key] = rewriteInactiveActiveFilter(value)
      continue
    }
    if (key === '_not') {
      out[key] = rewriteInactiveActiveFilter(value)
      continue
    }
    if (key === 'is_active' && isInactiveActiveConstraint(value)) {
      extras.push(HASURA_INACTIVE_ACTIVE_WHERE)
      continue
    }
    out[key] = value
  }

  if (!extras.length) return out
  const base = Object.keys(out).length ? [out] : []
  return { _and: [...base, ...extras] }
}
