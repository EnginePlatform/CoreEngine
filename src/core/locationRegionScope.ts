import { currentUser } from '@/core/currentUser'
import { isLocationLookupFilterField } from '@/core/dynamicFilterValues'
import { bridgeReadItem } from '@/core/graphql/itemsBridge'

type RegionCache = {
  locationId: string
  regionId: string | null
}

let regionCache: RegionCache | null = null
let regionPromise: Promise<string | null> | null = null
let regionPromiseLocationId: string | null = null

function scalarId(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (value && typeof value === 'object' && 'id' in value) {
    return scalarId((value as { id?: unknown }).id)
  }
  return null
}

/** Session site even when Access all locations is on (`$CURRENT_LOCATION` is empty then). */
export async function resolveSessionLocationId(): Promise<string | null> {
  const me = await currentUser()
  const current = me.currentLocationId?.trim() || ''
  if (current) return current
  return me.locationId?.trim() || null
}

export function clearCurrentLocationRegionCache(): void {
  regionCache = null
  regionPromise = null
  regionPromiseLocationId = null
}

/**
 * Catalog Region id for the session Location.
 * Empty Region / missing site / read failure → null (caller leaves search unscoped).
 */
export async function resolveCurrentLocationRegionId(): Promise<string | null> {
  const locationId = await resolveSessionLocationId()
  if (!locationId) return null
  if (regionCache?.locationId === locationId) return regionCache.regionId
  if (regionPromise && regionPromiseLocationId === locationId) return regionPromise

  regionPromiseLocationId = locationId
  regionPromise = (async () => {
    try {
      const row = await bridgeReadItem('location', locationId, {
        fields: ['id', 'region'],
      })
      const regionId = scalarId(row.region)
      regionCache = { locationId, regionId }
      return regionId
    } catch {
      regionCache = { locationId, regionId: null }
      return null
    } finally {
      regionPromise = null
      regionPromiseLocationId = null
    }
  })()

  return regionPromise
}

/** Directus-style Location search filter, or null = do not constrain. */
export async function currentLocationRegionFilter(): Promise<Record<string, unknown> | null> {
  const regionId = await resolveCurrentLocationRegionId()
  if (!regionId) return null
  return { region: { _eq: regionId } }
}

/** Region scope for a list-filter Location lookup; null for other fields. */
export async function listLocationLookupSearchFilter(field: {
  field?: string
  relatedCollection?: string
}): Promise<Record<string, unknown> | null> {
  if (!isLocationLookupFilterField(field)) return null
  return currentLocationRegionFilter()
}

export function mergeListFilterScope(
  first: Record<string, unknown> | null | undefined,
  second: Record<string, unknown> | null | undefined,
): Record<string, unknown> | undefined {
  const parts = [first, second].filter(
    (part): part is Record<string, unknown> =>
      part != null && Object.keys(part).length > 0,
  )
  if (!parts.length) return undefined
  if (parts.length === 1) return parts[0]
  return { _and: parts }
}
