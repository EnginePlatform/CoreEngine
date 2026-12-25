import {
  currentUser,
  peekCachedCurrentLocationId,
  peekCachedCurrentUserId,
} from '@/core/currentUser'

export const DYNAMIC_FILTER_TOKEN_TODAY = '$today'
export const DYNAMIC_FILTER_TOKEN_YESTERDAY = '$yesterday'
export const DYNAMIC_FILTER_TOKEN_CURRENT_USER = '$CURRENT_USER'
export const DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION = '$CURRENT_LOCATION'

export const DYNAMIC_FILTER_VALUE_TOKENS = [
  DYNAMIC_FILTER_TOKEN_TODAY,
  DYNAMIC_FILTER_TOKEN_YESTERDAY,
  DYNAMIC_FILTER_TOKEN_CURRENT_USER,
  DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION,
] as const

const LOCATION_LOOKUP_COLLECTIONS = new Set(['location', 'locations'])
const USER_LOOKUP_COLLECTIONS = new Set(['users', 'app_users', 'directus_users'])
const USER_LOOKUP_FIELDS = new Set([
  'owner_id',
  'owner',
  'user_created',
  'user_updated',
])

/** Warm session identity so `$CURRENT_USER` / `$CURRENT_LOCATION` can resolve. */
export async function ensureDynamicFilterContext(): Promise<void> {
  await currentUser()
}

/** True for Location lookups (system `location_id` or any M2O to Locations). */
export function isLocationLookupFilterField(field: {
  field?: string
  relatedCollection?: string
}): boolean {
  const related = field.relatedCollection?.trim().toLowerCase() ?? ''
  if (LOCATION_LOOKUP_COLLECTIONS.has(related)) return true
  const name = field.field?.trim() ?? ''
  if (!name) return false
  const leaf = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name
  return leaf === 'location_id'
}

export function isCurrentLocationFilterValue(value: unknown): boolean {
  return value === DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION
}

/** True for Owner / audit user lookups (system FKs or any M2O to Users). */
export function isUserLookupFilterField(field: {
  field?: string
  relatedCollection?: string
}): boolean {
  const related = field.relatedCollection?.trim().toLowerCase() ?? ''
  if (USER_LOOKUP_COLLECTIONS.has(related)) return true
  const name = field.field?.trim() ?? ''
  if (!name) return false
  const leaf = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name
  return USER_LOOKUP_FIELDS.has(leaf)
}

export function isCurrentUserFilterValue(value: unknown): boolean {
  return value === DYNAMIC_FILTER_TOKEN_CURRENT_USER
}

export type DynamicFilterValueToken = (typeof DYNAMIC_FILTER_VALUE_TOKENS)[number]

export function isDynamicFilterValue(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('$')
}

export function resolveDynamicFilterValue(
  value: unknown,
  referenceDate: Date = new Date(),
): Date | unknown {
  if (!isDynamicFilterValue(value)) return value

  if (value === DYNAMIC_FILTER_TOKEN_CURRENT_USER) {
    return peekCachedCurrentUserId() ?? value
  }

  if (value === DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION) {
    return peekCachedCurrentLocationId()
  }

  const date = new Date(referenceDate)
  date.setHours(0, 0, 0, 0)

  switch (value) {
    case DYNAMIC_FILTER_TOKEN_TODAY:
      return date
    case DYNAMIC_FILTER_TOKEN_YESTERDAY:
      date.setDate(date.getDate() - 1)
      return date
    default:
      return value
  }
}

function formatDateOnly(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function resolveDynamicFilterValueForField(
  value: unknown,
  fieldType?: string,
  referenceDate: Date = new Date(),
): unknown {
  if (!isDynamicFilterValue(value)) return value

  const resolved = resolveDynamicFilterValue(value, referenceDate)
  if (!(resolved instanceof Date)) return resolved

  if (fieldType === 'date') {
    return formatDateOnly(resolved)
  }

  return resolved.toISOString()
}
