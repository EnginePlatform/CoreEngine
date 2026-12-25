/**
 * Location asset lists receive Directus-style filters from GraphQL/records.
 * Walk `_and` because list lookup search ANDs cascade ids with Region scope.
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function scalarId(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  const rec = asRecord(value)
  if (rec && 'id' in rec) return scalarId(rec.id)
  return null
}

function idsFromIdFilter(idFilter: unknown): string[] {
  if (idFilter == null) return []
  if (typeof idFilter === 'string' || typeof idFilter === 'number') {
    const id = String(idFilter).trim()
    return id ? [id] : []
  }
  const rec = asRecord(idFilter)
  if (!rec) return []
  if (rec._eq != null) {
    const id = scalarId(rec._eq)
    return id ? [id] : []
  }
  if (Array.isArray(rec._in)) {
    return rec._in.map((item) => scalarId(item)).filter((id): id is string => Boolean(id))
  }
  return []
}

function regionEqFromRegionFilter(regionFilter: unknown): string | null {
  if (regionFilter == null) return null
  const direct = scalarId(regionFilter)
  if (direct && (typeof regionFilter === 'string' || typeof regionFilter === 'number')) {
    return direct
  }
  const rec = asRecord(regionFilter)
  if (!rec) return null
  if (rec._eq != null) return scalarId(rec._eq)
  return null
}

function walkAnd<T>(
  filter: unknown,
  read: (record: Record<string, unknown>) => T | null,
): T | null {
  if (Array.isArray(filter)) {
    for (const item of filter) {
      const found = walkAnd(item, read)
      if (found != null && !(Array.isArray(found) && found.length === 0)) return found
    }
    return null
  }
  const record = asRecord(filter)
  if (!record) return null
  if (Array.isArray(record._and)) {
    for (const item of record._and) {
      const found = walkAnd(item, read)
      if (found != null && !(Array.isArray(found) && found.length === 0)) return found
    }
  }
  return read(record)
}

/** Ids from `{ id: { _eq|_in } }` including nested `_and`. */
export function idsFromLocationListFilter(filter: unknown): string[] {
  const ids = walkAnd(filter, (record) => {
    const found = idsFromIdFilter(record.id)
    return found.length ? found : null
  })
  return ids ?? []
}

/** Catalog Region id from `{ region: { _eq } }` including nested `_and`. */
export function regionEqFromLocationListFilter(filter: unknown): string | null {
  return walkAnd(filter, (record) => regionEqFromRegionFilter(record.region))
}
