import { normalizeKey, readPath } from '@/core/utils/object'

/** Scalar values copied off source M2O objects before display flattening. */
export const SOURCE_NESTED_VALUES_KEY = '__crmSourceNested'

export interface RelatedTransferResolveContext {
  parentRecord?: Record<string, unknown>
  parentId?: string | number
  sourceRecord?: Record<string, unknown>
  sourcePrimaryKey?: string
  /** Session / View-as-role actor for `$CURRENT_USER` tokens. */
  currentUserId?: string | number
  currentUserRecord?: Record<string, unknown>
}

const TOKEN_PATTERN = /^\$(parent|source)\.([A-Za-z0-9_.-]+)$/
const CURRENT_USER_TOKEN_PATTERN = /^\$CURRENT_USER(?:\.([A-Za-z0-9_.-]+))?$/
const NO_VALUE_OPERATORS = new Set(['_null', '_nnull'])
const LOGICAL_OPERATORS = new Set(['_and', '_or'])

export function resolveRelatedTransferValue(
  value: unknown,
  context: RelatedTransferResolveContext,
): unknown {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    const currentUser = CURRENT_USER_TOKEN_PATTERN.exec(trimmed)
    if (currentUser) {
      return resolveCurrentUserToken(currentUser[1] ?? '', context)
    }
    const token = TOKEN_PATTERN.exec(trimmed)
    if (!token) return value
    return resolveToken(token[1], token[2], context)
  }

  if (Array.isArray(value)) {
    return value
      .map((item) => resolveRelatedTransferValue(item, context))
      .filter((item) => item !== undefined)
  }

  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).reduce<Record<string, unknown>>(
      (resolved, [key, item]) => {
        const nextValue = resolveRelatedTransferValue(item, context)
        if (nextValue !== undefined) {
          resolved[key] = nextValue
        }
        return resolved
      },
      {},
    )
  }

  return value
}

export function resolveRelatedTransferFilter(
  filter: Record<string, unknown> | null | undefined,
  context: RelatedTransferResolveContext,
): Record<string, unknown> | null {
  if (!filter) return null
  const resolved = pruneEmptyFilter(
    rewriteArrayEqualityOperators(resolveRelatedTransferValue(filter, context)),
  )
  return isPlainRecord(resolved) && Object.keys(resolved).length > 0
    ? resolved
    : null
}

/**
 * Parent M2M tokens resolve to id arrays. Rewrite `_eq`/`_neq` to `_in`/`_nin`
 * so Equipment set.equipment can match Profile.equipment (many).
 */
function rewriteArrayEqualityOperators(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => rewriteArrayEqualityOperators(item))
  }
  if (!isPlainRecord(value)) return value

  const result: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (key === '_eq' && Array.isArray(item)) {
      result._in = rewriteArrayEqualityOperators(item)
      continue
    }
    if (key === '_neq' && Array.isArray(item)) {
      result._nin = rewriteArrayEqualityOperators(item)
      continue
    }
    result[key] = rewriteArrayEqualityOperators(item)
  }
  return result
}

/** True when a resolved filter contains `_in: []` / `_nin: []` (match nothing). */
export function filterHasEmptyInList(filter: unknown): boolean {
  if (Array.isArray(filter)) return filter.some((item) => filterHasEmptyInList(item))
  if (!isPlainRecord(filter)) return false
  for (const [key, item] of Object.entries(filter)) {
    if ((key === '_in' || key === '_nin') && Array.isArray(item) && item.length === 0) {
      return true
    }
    if (filterHasEmptyInList(item)) return true
  }
  return false
}

function resolveToken(
  source: string,
  path: string,
  context: RelatedTransferResolveContext,
): unknown {
  if (source === 'parent' && path === 'id' && context.parentId !== undefined) {
    return context.parentId
  }
  if (source === 'source' && path === 'id' && context.sourcePrimaryKey) {
    return readPath(context.sourceRecord, context.sourcePrimaryKey)
  }

  const record = source === 'parent' ? context.parentRecord : context.sourceRecord
  const direct = readPath(record, path)
  if (direct !== undefined) return direct
  if (source === 'source') return readStashedSourcePath(record, path)
  return undefined
}

function resolveCurrentUserToken(
  path: string,
  context: RelatedTransferResolveContext,
): unknown {
  const normalized = path.trim()
  if (!normalized || normalized === 'id') {
    return context.currentUserId !== undefined && context.currentUserId !== null
      ? context.currentUserId
      : undefined
  }
  const direct = readPath(context.currentUserRecord, normalized)
  return direct !== undefined ? direct : undefined
}

function readStashedSourcePath(
  record: Record<string, unknown> | undefined,
  path: string,
): unknown {
  if (!record) return undefined
  const stashed = record[SOURCE_NESTED_VALUES_KEY]
  if (!stashed || typeof stashed !== 'object' || Array.isArray(stashed)) return undefined

  const bag = stashed as Record<string, unknown>
  if (Object.prototype.hasOwnProperty.call(bag, path)) return bag[path]

  const normalized = path.split('.').map((part) => normalizeKey(part)).join('.')
  for (const [key, value] of Object.entries(bag)) {
    const candidate = key.split('.').map((part) => normalizeKey(part)).join('.')
    if (candidate === normalized) return value
  }
  return undefined
}

/** Coerce M2O/relation objects to a scalar id for GraphQL filter operands. */
function coerceFilterOperand(value: unknown, keepEmptyArray = false): unknown {
  if (value === null || value === undefined || value === '') return undefined
  if (Array.isArray(value)) {
    const items = value
      .map((item) => coerceFilterOperand(item, keepEmptyArray))
      .filter((item) => item !== undefined)
    if (items.length > 0) return items
    return keepEmptyArray ? [] : undefined
  }
  if (isPlainRecord(value)) {
    // M2M junction rows: prefer related FK (equipment_id) over junction row id.
    const fkKeys = Object.keys(value).filter(
      (key) =>
        key !== 'id' &&
        !key.startsWith('_') &&
        (key.endsWith('_id') || key === 'item' || key === 'related'),
    )
    if (fkKeys.length > 0) {
      // Prefer the last FK (junction "other side") when both parent + related exist.
      for (let index = fkKeys.length - 1; index >= 0; index -= 1) {
        const nested = coerceFilterOperand(value[fkKeys[index]!], keepEmptyArray)
        if (nested !== undefined) return nested
      }
    }
    const id = value.id
    if (id !== undefined && id !== null && id !== '') return id
  }
  return value
}

function pruneEmptyFilter(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value
      .map(pruneEmptyFilter)
      .filter((item) => item !== undefined)
    return items.length > 0 ? items : undefined
  }

  if (!isPlainRecord(value)) {
    return value === null || value === undefined ? undefined : value
  }

  const entries = Object.entries(value)
    .map(([key, item]) => {
      if (
        key.startsWith('_') &&
        !LOGICAL_OPERATORS.has(key) &&
        !NO_VALUE_OPERATORS.has(key)
      ) {
        const keepEmptyArray = key === '_in' || key === '_nin'
        const coerced = coerceFilterOperand(item, keepEmptyArray)
        // Keep `_in: []` so callers can treat it as match-nothing (do not drop the clause).
        if (keepEmptyArray && Array.isArray(coerced)) {
          return [key, coerced] as const
        }
        return [key, pruneEmptyFilter(coerced)] as const
      }
      return [key, pruneEmptyFilter(item)] as const
    })
    .filter(([, item]) => item !== undefined)

  if (entries.length === 0) return undefined

  if (
    entries.length === 1 &&
    LOGICAL_OPERATORS.has(entries[0][0]) &&
    Array.isArray(entries[0][1]) &&
    entries[0][1].length === 0
  ) {
    return undefined
  }

  return Object.fromEntries(entries)
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}
