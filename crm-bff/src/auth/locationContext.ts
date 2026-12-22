/**
 * Location scope from verified identity (`app_users`), never from the request.
 *
 * - access_all_locations: explicit audited grant — no location filter; create requires location_id.
 * - else location_id (active): stamp/filter to that location.
 * - else: deny on location-scoped entities (fail closed).
 * Admins are not implicitly all-locations.
 */
import { query } from '../db/pool.js'
import type { MeUser } from '../adapters/usersAdapter.js'

export type LocationScopeMode = 'deny' | 'scoped' | 'all'

export type LocationScope = {
  mode: LocationScopeMode
  /** Present only when mode === 'scoped'. */
  locationId: string | null
}

async function locationIsActive(locationId: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.app_locations
     WHERE id = $1::uuid AND is_active = true
     LIMIT 1`,
    [locationId],
  )
  return Boolean(rows[0]?.id)
}

function cacheLocationScope(me: MeUser, scope: LocationScope): LocationScope {
  me.locationScope = scope
  return scope
}

/**
 * Resolve location scope from DB-backed me fields only.
 * Caches on `me.locationScope` for the request (expand/list/rollup reuse).
 */
export async function resolveLocationScope(
  me: MeUser | null | undefined,
): Promise<LocationScope> {
  if (!me) return { mode: 'deny', locationId: null }
  if (me.locationScope) return me.locationScope
  if (me.accessAllLocations === true) {
    return cacheLocationScope(me, { mode: 'all', locationId: null })
  }
  const assigned =
    typeof me.locationId === 'string' ? me.locationId.trim() : ''
  if (!assigned) {
    return cacheLocationScope(me, { mode: 'deny', locationId: null })
  }
  if (!(await locationIsActive(assigned))) {
    return cacheLocationScope(me, { mode: 'deny', locationId: null })
  }
  return cacheLocationScope(me, { mode: 'scoped', locationId: assigned })
}

/**
 * Attach currentLocationId from DB home location (scoped only).
 * Does not accept request-supplied location ids.
 * Also warms `me.locationScope` so later helpers skip the active-location query.
 */
export async function applyLocationContext(me: MeUser): Promise<MeUser> {
  const next: MeUser = { ...me, locationScope: null }
  const scope = await resolveLocationScope(next)
  return {
    ...next,
    currentLocationId: scope.mode === 'scoped' ? scope.locationId : null,
    locationScope: scope,
  }
}

/** Locations the caller may use when setting location_id (all-locations grant). */
export async function listActiveLocationIds(): Promise<string[]> {
  try {
    const rows = await query<{ id: string }>(
      `SELECT id::text AS id
       FROM public.app_locations
       WHERE is_active = true
       ORDER BY name ASC`,
      [],
    )
    return rows.map((row) => String(row.id || '').trim()).filter(Boolean)
  } catch {
    return []
  }
}

/** Locations the caller may pick for create stamp / self home location. */
export async function listAvailableLocationIdsForMe(
  me: MeUser,
): Promise<string[]> {
  if (me.accessAllLocations) return listActiveLocationIds()
  const assigned =
    typeof me.locationId === 'string' ? me.locationId.trim() : ''
  if (!assigned) return []
  if (await locationIsActive(assigned)) return [assigned]
  return []
}

/** Prefer seeded Default location; else first active location. */
export async function resolveDefaultActiveLocationId(): Promise<string | null> {
  try {
    const preferred = await query<{ id: string }>(
      `SELECT id::text AS id
       FROM public.app_locations
       WHERE lower(name) = 'default' AND is_active = true
       LIMIT 1`,
      [],
    )
    if (preferred[0]?.id) return preferred[0].id
    const ids = await listActiveLocationIds()
    return ids[0] ?? null
  } catch {
    return null
  }
}

/**
 * Active home location for an app user (null when missing / inactive).
 * Used when Modify-all assigns `owner_id` so the recipient can pass location RLS.
 */
export async function resolveActiveHomeLocationId(
  userId: string,
): Promise<string | null> {
  const id = typeof userId === 'string' ? userId.trim() : ''
  if (!id) return null
  try {
    const rows = await query<{ location_id: string | null }>(
      `SELECT location_id::text AS location_id
       FROM public.app_users
       WHERE id = $1::uuid
       LIMIT 1`,
      [id],
    )
    const home =
      typeof rows[0]?.location_id === 'string' ? rows[0].location_id.trim() : ''
    if (!home) return null
    if (!(await locationIsActive(home))) return null
    return home
  } catch {
    return null
  }
}

/**
 * Location stamp for creates on location-scoped entities.
 * - scoped → home location
 * - all → client location_id, else assigned owner's home (inbox / Change Owner
 *   creates), else actor home, else working current, else Default/first active
 * - deny → null (caller throws)
 */
export async function resolveCreateLocationStamp(
  me: MeUser | null | undefined,
  clientLocationId: string | null | undefined,
  options?: { assignedOwnerId?: string | null },
): Promise<string | null> {
  const scope = await resolveLocationScope(me)
  if (scope.mode === 'scoped' && scope.locationId) return scope.locationId
  if (scope.mode !== 'all') return null

  const fromClient =
    typeof clientLocationId === 'string' ? clientLocationId.trim() : ''
  if (fromClient) {
    if (await locationIsActive(fromClient)) return fromClient
    return null
  }

  const assignedOwner =
    typeof options?.assignedOwnerId === 'string'
      ? options.assignedOwnerId.trim()
      : ''
  if (assignedOwner) {
    const ownerHome = await resolveActiveHomeLocationId(assignedOwner)
    if (ownerHome) return ownerHome
  }

  const home = typeof me?.locationId === 'string' ? me.locationId.trim() : ''
  if (home && (await locationIsActive(home))) return home

  const current =
    typeof me?.currentLocationId === 'string' ? me.currentLocationId.trim() : ''
  if (current && (await locationIsActive(current))) return current

  return resolveDefaultActiveLocationId()
}