import { query, withTransaction } from '../db/pool.js'
import { PASSWORD_CHANGE_REQUIRED } from '../auth/accessGuards.js'
import { applyRolePreview } from '../auth/rolePreview.js'
import { applyLocationContext } from '../auth/locationContext.js'
import { fetchMe, type MeUser } from '../adapters/usersAdapter.js'
import { REGISTRY_PLATFORM_ENTITIES } from '../schema/platformEntities.js'
import { isUsersAssetCollection } from '../users/userNames.js'
import {
  clampSensitivity,
  clearFieldSecurityCache,
  MAX_SENSITIVITY,
} from './fieldSecurity.js'

// Entity checks resolve the role and the matrix row in one statement.
// `me.roleId` is either app_roles.backend_role_id or app_roles.id::text.

export type FilePermissionAction =
  | 'seeFiles'
  | 'uploadFiles'
  | 'changeFiles'
  | 'deleteFiles'

export type PermissionAction =
  | 'create'
  | 'read'
  | 'update'
  | 'delete'
  | 'import'
  | 'export'
  | FilePermissionAction

/**
 * Objects hidden from the role permission matrix (platform + internal app
 * collections that are not day-to-day CRM CRUD targets).
 */
export const ROLE_PERMISSION_EXCLUDED_ENTITIES = new Set<string>([
  ...REGISTRY_PLATFORM_ENTITIES,
  'doc_template',
  'doc_template_snapshot',
  'doc_value',
  'doc_value_set',
  'languages',
])

function excludedEntityNames(): string[] {
  return [...ROLE_PERMISSION_EXCLUDED_ENTITIES]
}

export interface RolePermissionRow {
  entityApiName: string
  canCreate: boolean
  canRead: boolean
  canUpdate: boolean
  canDelete: boolean
  canImport: boolean
  canExport: boolean
  /**
   * Bypass owner row security for reads (list/get/aggregate).
   * Still requires can_read. Modify All implies View All.
   */
  canViewAll: boolean
  /**
   * Bypass owner row security for update/delete/restore.
   * Still requires can_update / can_delete. Implies canViewAll for RLS.
   */
  canModifyAll: boolean
  /**
   * Bypass location filter for **reads** on this entity (still needs can_read).
   * Independent of owner View all and of user access_all_locations.
   * Does not allow create/update/delete outside the user’s home location.
   */
  canViewAllLocations: boolean
  /** List / preview / download files attached to records of this object. */
  canSeeFiles: boolean
  /** Upload or link files onto records of this object. */
  canUploadFiles: boolean
  /** Edit file metadata (title, description, …) on records of this object. */
  canChangeFiles: boolean
  /** Unlink / delete files on records of this object. */
  canDeleteFiles: boolean
  /** Highest fields.sensitivity tier this role may read (0 = none). */
  maxReadSensitivity: number
  /** Highest fields.sensitivity tier this role may edit; never above read. */
  maxEditSensitivity: number
}

export interface RolePermissionInput {
  entityApiName: string
  canCreate: boolean
  canRead: boolean
  canUpdate: boolean
  canDelete: boolean
  canImport: boolean
  canExport: boolean
  canViewAll?: boolean | null
  canModifyAll?: boolean | null
  canViewAllLocations?: boolean | null
  canSeeFiles?: boolean | null
  canUploadFiles?: boolean | null
  canChangeFiles?: boolean | null
  canDeleteFiles?: boolean | null
  maxReadSensitivity?: number | null
  maxEditSensitivity?: number | null
}

/** Owner-RLS bypass flags for a role on one entity. */
export type RoleOwnerBypass = {
  viewAll: boolean
  modifyAll: boolean
}

/** Location-scope bypass (read-only) for a role on one entity. */
export type RoleLocationBypass = {
  viewAllLocations: boolean
}

type CachedEntityBypass = RoleOwnerBypass & RoleLocationBypass

const OWNER_BYPASS_CACHE_TTL_MS = 30_000
const ownerBypassCache = new Map<
  string,
  { byEntity: Map<string, CachedEntityBypass>; expiresAt: number }
>()

export function clearRoleOwnerBypassCache(): void {
  ownerBypassCache.clear()
}

/** Admin-equivalent matrix row (full CRUD, every sensitivity tier). */
export function fullAccessPermissionRow(entityApiName: string): RolePermissionRow {
  return {
    entityApiName,
    canCreate: true,
    canRead: true,
    canUpdate: true,
    canDelete: true,
    canImport: true,
    canExport: true,
    canViewAll: true,
    canModifyAll: true,
    canViewAllLocations: true,
    canSeeFiles: true,
    canUploadFiles: true,
    canChangeFiles: true,
    canDeleteFiles: true,
    maxReadSensitivity: MAX_SENSITIVITY,
    maxEditSensitivity: MAX_SENSITIVITY,
  }
}

/** Resolve app_roles.id from me.roleId (backend_role_id or uuid). */
export async function resolveAppRoleId(
  roleRef: string | null | undefined,
): Promise<string | null> {
  const raw = String(roleRef || '').trim()
  if (!raw) return null
  const rows = await query<{ id: string }>(
    `SELECT id::text AS id
     FROM public.app_roles
     WHERE backend_role_id = $1 OR id::text = $1
     LIMIT 1`,
    [raw],
  )
  return rows[0]?.id ?? null
}

export async function listRolePermissions(
  roleId: string,
): Promise<RolePermissionRow[]> {
  const appRoleId = await resolveAppRoleId(roleId)
  if (!appRoleId) return []

  const rows = await query<{
    entity_api_name: string
    can_create: boolean
    can_read: boolean
    can_update: boolean
    can_delete: boolean
    can_import: boolean
    can_export: boolean
    can_view_all: boolean
    can_modify_all: boolean
    can_view_all_locations: boolean
    can_see_files: boolean
    can_upload_files: boolean
    can_change_files: boolean
    can_delete_files: boolean
    max_read_sensitivity: number | null
    max_edit_sensitivity: number | null
  }>(
    `SELECT entity_api_name, can_create, can_read, can_update, can_delete,
            can_import, can_export, can_view_all, can_modify_all,
            can_view_all_locations,
            can_see_files, can_upload_files, can_change_files, can_delete_files,
            max_read_sensitivity, max_edit_sensitivity
     FROM public.role_permissions
     WHERE role_id = $1::uuid
     ORDER BY entity_api_name ASC`,
    [appRoleId],
  )

  return rows.map((row) => {
    const canModifyAll = Boolean(row.can_modify_all)
    const canViewAllLocations = Boolean(row.can_view_all_locations)
    const canRead = Boolean(row.can_read) || canViewAllLocations
    const canSeeFiles = canRead && Boolean(row.can_see_files)
    return {
      entityApiName: row.entity_api_name,
      canCreate: Boolean(row.can_create),
      canRead,
      canUpdate: Boolean(row.can_update),
      canDelete: Boolean(row.can_delete),
      canImport: Boolean(row.can_import),
      canExport: Boolean(row.can_export),
      canViewAll: canModifyAll || Boolean(row.can_view_all),
      canModifyAll,
      canViewAllLocations,
      canSeeFiles,
      canUploadFiles: canSeeFiles && Boolean(row.can_upload_files),
      canChangeFiles: canSeeFiles && Boolean(row.can_change_files),
      canDeleteFiles: canSeeFiles && Boolean(row.can_delete_files),
      maxReadSensitivity: clampSensitivity(row.max_read_sensitivity),
      maxEditSensitivity: clampSensitivity(row.max_edit_sensitivity),
    }
  })
}

/** Replace all permissions for a role (full matrix upsert). */
export async function replaceRolePermissions(
  roleId: string,
  permissions: RolePermissionInput[],
): Promise<RolePermissionRow[]> {
  const appRoleId = await resolveAppRoleId(roleId)
  if (!appRoleId) throw new Error(`Role not found: ${roleId}`)

  const cleaned = permissions
    .map((row) => {
      const maxRead = clampSensitivity(row.maxReadSensitivity)
      const canModifyAll = Boolean(row.canModifyAll)
      const canViewAllLocations = Boolean(row.canViewAllLocations)
      const canRead = Boolean(row.canRead) || canViewAllLocations
      const canUpdate = Boolean(row.canUpdate)
      // Older snapshots omit file flags — keep prior read/update-derived behaviour.
      const canSeeFiles =
        canRead &&
        (row.canSeeFiles == null ? canRead : Boolean(row.canSeeFiles))
      return {
        entityApiName: String(row.entityApiName || '').trim(),
        canCreate: Boolean(row.canCreate),
        canRead,
        canUpdate,
        canDelete: Boolean(row.canDelete),
        canImport: Boolean(row.canImport),
        canExport: Boolean(row.canExport),
        canModifyAll,
        canViewAll: canModifyAll || Boolean(row.canViewAll),
        canViewAllLocations,
        canSeeFiles,
        canUploadFiles:
          canSeeFiles &&
          (row.canUploadFiles == null ? canUpdate : Boolean(row.canUploadFiles)),
        canChangeFiles:
          canSeeFiles &&
          (row.canChangeFiles == null ? canUpdate : Boolean(row.canChangeFiles)),
        canDeleteFiles:
          canSeeFiles &&
          (row.canDeleteFiles == null ? canUpdate : Boolean(row.canDeleteFiles)),
        maxReadSensitivity: maxRead,
        maxEditSensitivity: Math.min(clampSensitivity(row.maxEditSensitivity), maxRead),
      }
    })
    .filter(
      (row) =>
        row.entityApiName && !ROLE_PERMISSION_EXCLUDED_ENTITIES.has(row.entityApiName),
    )

  const excluded = excludedEntityNames()
  await withTransaction(async (tx) => {
    await tx(
      `DELETE FROM public.role_permissions
       WHERE role_id = $1::uuid
         AND NOT (entity_api_name = ANY($2::text[]))`,
      [appRoleId, excluded],
    )

    for (const row of cleaned) {
      // Skip empty rows (no access) — absence means deny.
      if (
        !row.canCreate &&
        !row.canRead &&
        !row.canUpdate &&
        !row.canDelete &&
        !row.canImport &&
        !row.canExport &&
        !row.canViewAll &&
        !row.canModifyAll &&
        !row.canViewAllLocations &&
        !row.canSeeFiles &&
        !row.canUploadFiles &&
        !row.canChangeFiles &&
        !row.canDeleteFiles
      ) {
        continue
      }
      await tx(
        `INSERT INTO public.role_permissions (
           role_id, entity_api_name, can_create, can_read, can_update, can_delete,
           can_import, can_export, can_view_all, can_modify_all, can_view_all_locations,
           can_see_files, can_upload_files, can_change_files, can_delete_files,
           max_read_sensitivity, max_edit_sensitivity
         ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
        [
          appRoleId,
          row.entityApiName,
          row.canCreate,
          row.canRead,
          row.canUpdate,
          row.canDelete,
          row.canImport,
          row.canExport,
          row.canViewAll,
          row.canModifyAll,
          row.canViewAllLocations,
          row.canSeeFiles,
          row.canUploadFiles,
          row.canChangeFiles,
          row.canDeleteFiles,
          row.maxReadSensitivity,
          row.maxEditSensitivity,
        ],
      )
    }
  })
  clearFieldSecurityCache()
  clearRoleOwnerBypassCache()

  return listRolePermissions(appRoleId)
}

/** Seed full CRUD for every non-platform entity (used when creating a role). */
export async function seedFullPermissionsForRole(roleId: string): Promise<void> {
  const appRoleId = await resolveAppRoleId(roleId)
  if (!appRoleId) return
  const excluded = excludedEntityNames()
  await query(
    `INSERT INTO public.role_permissions (
       role_id, entity_api_name, can_create, can_read, can_update, can_delete,
       can_import, can_export,
       can_see_files, can_upload_files, can_change_files, can_delete_files
     )
     SELECT $1::uuid, e.api_name, true, true, true, true, true, true,
            true, true, true, true
     FROM public.entities e
     WHERE e.deleted_at IS NULL
       AND upper(COALESCE(e.backend_target, '')) <> 'PLATFORM'
       AND NOT (e.api_name = ANY($2::text[]))
       AND COALESCE((e.backend_config->>'internal')::boolean, false) = false
     ON CONFLICT (role_id, entity_api_name) DO NOTHING`,
    [appRoleId, excluded],
  )
}

/**
 * After full_pack seed, set View all / Modify all / View all locations on
 * selected entities (domain packs: Sales Manager sees every rep’s owned rows;
 * catalog readers see every site).
 */
export async function setRoleOwnerBypassOnEntities(
  roleId: string,
  options: {
    canViewAllOn?: string[] | null
    canModifyAllOn?: string[] | null
    canViewAllLocationsOn?: string[] | null
  },
): Promise<void> {
  const appRoleId = await resolveAppRoleId(roleId)
  if (!appRoleId) return

  const modifyAll = [
    ...new Set(
      (options.canModifyAllOn ?? [])
        .map((name) => String(name || '').trim().toLowerCase())
        .filter(Boolean),
    ),
  ]
  const viewAll = [
    ...new Set([
      ...modifyAll,
      ...(options.canViewAllOn ?? [])
        .map((name) => String(name || '').trim().toLowerCase())
        .filter(Boolean),
    ]),
  ]
  const viewAllLocations = [
    ...new Set(
      (options.canViewAllLocationsOn ?? [])
        .map((name) => String(name || '').trim().toLowerCase())
        .filter(Boolean),
    ),
  ]
  if (!viewAll.length && !modifyAll.length && !viewAllLocations.length) return

  const entities = [...new Set([...viewAll, ...viewAllLocations])]
  for (const entityApiName of entities) {
    const canModifyAll = modifyAll.includes(entityApiName)
    const canViewAll = viewAll.includes(entityApiName) || canModifyAll
    const canViewAllLocations = viewAllLocations.includes(entityApiName)
    await query(
      `UPDATE public.role_permissions
       SET can_view_all = CASE WHEN $3 THEN true ELSE can_view_all END,
           can_modify_all = CASE WHEN $4 THEN true ELSE can_modify_all END,
           can_view_all_locations = CASE WHEN $5 THEN true ELSE can_view_all_locations END,
           can_read = CASE WHEN $5 THEN true ELSE can_read END,
           updated_at = now()
       WHERE role_id = $1::uuid
         AND entity_api_name = $2`,
      [appRoleId, entityApiName, canViewAll, canModifyAll, canViewAllLocations],
    )
  }
  clearRoleOwnerBypassCache()
}

export async function isRoleAdmin(roleRef: string | null | undefined): Promise<boolean> {
  const raw = String(roleRef || '').trim()
  if (!raw) return false
  const rows = await query<{ is_admin: boolean }>(
    `SELECT COALESCE(is_admin, false) AS is_admin
     FROM public.app_roles
     WHERE backend_role_id = $1 OR id::text = $1
     LIMIT 1`,
    [raw],
  )
  return Boolean(rows[0]?.is_admin)
}

type PermissionFlags = {
  canCreate: boolean
  canRead: boolean
  canUpdate: boolean
  canDelete: boolean
  canImport: boolean
  canExport: boolean
  canSeeFiles: boolean
  canUploadFiles: boolean
  canChangeFiles: boolean
  canDeleteFiles: boolean
}

export type EntityPermissionOptions = {
  /** Required for non-admin self-update on `users`. */
  recordId?: string | null
}

/** True when `recordId` is this caller's app_users row (id or backend_user_id). */
export async function userRecordMatchesMe(
  me: MeUser,
  recordId: string,
): Promise<boolean> {
  const meId = String(me.id || '').trim()
  const target = String(recordId || '').trim()
  if (!meId || !target) return false
  if (meId === target) return true
  const rows = await query<{ ok: number }>(
    `SELECT 1 AS ok
     FROM public.app_users
     WHERE (backend_user_id = $1 OR id::text = $1)
       AND (backend_user_id = $2 OR id::text = $2)
     LIMIT 1`,
    [meId, target],
  )
  return Boolean(rows[0])
}

/**
 * One round trip: match app_roles by backend_role_id or id, then the matrix row.
 * Missing role and missing row both return null (deny).
 */
async function loadPermissionFlags(
  roleRef: string | null | undefined,
  entityApiName: string,
): Promise<PermissionFlags | null> {
  const raw = String(roleRef || '').trim()
  if (!raw) return null
  const rows = await query<{
    can_create: boolean
    can_read: boolean
    can_update: boolean
    can_delete: boolean
    can_import: boolean
    can_export: boolean
    can_see_files: boolean
    can_upload_files: boolean
    can_change_files: boolean
    can_delete_files: boolean
  }>(
    `SELECT p.can_create, p.can_read, p.can_update, p.can_delete,
            p.can_import, p.can_export,
            p.can_see_files, p.can_upload_files, p.can_change_files, p.can_delete_files
     FROM public.app_roles r
     JOIN public.role_permissions p ON p.role_id = r.id
     WHERE (r.backend_role_id = $1 OR r.id::text = $1)
       AND p.entity_api_name = $2
     LIMIT 1`,
    [raw, entityApiName],
  )
  const row = rows[0]
  if (!row) return null
  const canRead = Boolean(row.can_read)
  const canSeeFiles = canRead && Boolean(row.can_see_files)
  return {
    canCreate: Boolean(row.can_create),
    canRead,
    canUpdate: Boolean(row.can_update),
    canDelete: Boolean(row.can_delete),
    canImport: Boolean(row.can_import),
    canExport: Boolean(row.can_export),
    canSeeFiles,
    canUploadFiles: canSeeFiles && Boolean(row.can_upload_files),
    canChangeFiles: canSeeFiles && Boolean(row.can_change_files),
    canDeleteFiles: canSeeFiles && Boolean(row.can_delete_files),
  }
}

function fileActionAllowed(
  flags: PermissionFlags,
  action: FilePermissionAction,
): boolean {
  if (action === 'seeFiles') return flags.canSeeFiles
  if (action === 'uploadFiles') return flags.canUploadFiles
  if (action === 'changeFiles') return flags.canChangeFiles
  return flags.canDeleteFiles
}

export function isFilePermissionAction(
  action: PermissionAction,
): action is FilePermissionAction {
  return (
    action === 'seeFiles' ||
    action === 'uploadFiles' ||
    action === 'changeFiles' ||
    action === 'deleteFiles'
  )
}

function entityScopeKey(entity: string): string {
  return String(entity || '')
    .trim()
    .toLowerCase()
}

async function loadRoleEntityBypassCache(
  roleRef: string,
): Promise<Map<string, CachedEntityBypass>> {
  const cached = ownerBypassCache.get(roleRef)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.byEntity
  }

  const rows = await query<{
    entity_api_name: string
    can_view_all: boolean
    can_modify_all: boolean
    can_view_all_locations: boolean
  }>(
    `SELECT p.entity_api_name, p.can_view_all, p.can_modify_all,
            COALESCE(p.can_view_all_locations, false) AS can_view_all_locations
     FROM public.app_roles r
     JOIN public.role_permissions p ON p.role_id = r.id
     WHERE r.backend_role_id = $1 OR r.id::text = $1`,
    [roleRef],
  )
  const byEntity = new Map<string, CachedEntityBypass>()
  for (const row of rows) {
    const modifyAll = Boolean(row.can_modify_all)
    byEntity.set(entityScopeKey(row.entity_api_name), {
      modifyAll,
      viewAll: modifyAll || Boolean(row.can_view_all),
      viewAllLocations: Boolean(row.can_view_all_locations),
    })
  }
  ownerBypassCache.set(roleRef, {
    byEntity,
    expiresAt: Date.now() + OWNER_BYPASS_CACHE_TTL_MS,
  })
  return byEntity
}

/**
 * View All / Modify All for owner RLS. Admins are handled by callers.
 * Cached briefly per role; cleared when the matrix is saved.
 */
export async function resolveRoleOwnerBypass(
  me: MeUser | null | undefined,
  entityApiName: string,
): Promise<RoleOwnerBypass> {
  const none: RoleOwnerBypass = { viewAll: false, modifyAll: false }
  if (!me?.id || me.adminAccess || me.roleAdminAccess) {
    return { viewAll: true, modifyAll: true }
  }
  const roleRef = String(me.roleId || '').trim()
  const entity = String(entityApiName || '').trim()
  if (!roleRef || !entity) return none

  try {
    const byEntity = await loadRoleEntityBypassCache(roleRef)
    const row = byEntity.get(entityScopeKey(entity))
    if (!row) return none
    return { viewAll: row.viewAll, modifyAll: row.modifyAll }
  } catch (error) {
    // Pre-migration DBs lack the columns — treat as no bypass.
    if ((error as { code?: string } | null)?.code === '42703') return none
    throw error
  }
}

/**
 * View all locations (read-only) for location-scoped objects.
 * Admins are **not** implied — they still need access_all_locations (or this
 * flag via role preview). Cached with owner bypass; cleared on matrix save.
 */
export async function resolveRoleLocationBypass(
  me: MeUser | null | undefined,
  entityApiName: string,
): Promise<RoleLocationBypass> {
  const none: RoleLocationBypass = { viewAllLocations: false }
  if (!me?.id) return none
  // Platform admins use access_all_locations, not this matrix flag.
  if (me.adminAccess || me.roleAdminAccess) return none
  const roleRef = String(me.roleId || '').trim()
  const entity = String(entityApiName || '').trim()
  if (!roleRef || !entity) return none

  try {
    const byEntity = await loadRoleEntityBypassCache(roleRef)
    const row = byEntity.get(entityScopeKey(entity))
    return { viewAllLocations: Boolean(row?.viewAllLocations) }
  } catch (error) {
    if ((error as { code?: string } | null)?.code === '42703') return none
    throw error
  }
}

/**
 * Enforce collection CRUD for an already-verified user (no JWT re-fetch).
 * Admins bypass. Matrix-excluded collections (docs, Setting, user_setting, …)
 * are **admin-only** — no authenticated read bypass (avoids leaking generated
 * document payloads / org settings). users/roles remain authenticated-read for
 * pickers. File bytes / metadata use parent ACL (`fileAccess.ts`) or an
 * explicit matrix row — never a blanket authenticated `files` browse.
 * Missing permission row = deny. Admin flags must come from `fetchMe` / DB.
 */
export async function assertMeEntityPermission(
  me: MeUser | null | undefined,
  entityApiName: string,
  action: PermissionAction,
  options?: EntityPermissionOptions,
): Promise<MeUser> {
  const entity = String(entityApiName || '').trim()
  if (!entity) throw new Error('entity is required')
  if (!me?.id) {
    throw new Error(`Permission denied: ${action} on ${entity}`)
  }
  // Forced password change applies to everyone (including admins) until cleared.
  if (me.mustChangePassword) {
    throw new Error(PASSWORD_CHANGE_REQUIRED)
  }
  // roleAdminAccess is loaded from app_roles.is_admin in postgresFetchMe —
  // no second isRoleAdmin query needed here.
  if (me.adminAccess || me.roleAdminAccess) return me

  // Platform / document / settings objects: admin only (all actions).
  if (ROLE_PERMISSION_EXCLUDED_ENTITIES.has(entity)) {
    throw new Error(`Permission denied: ${action} on ${entity}`)
  }

  // Picker assets: authenticated read only for users/roles/locations (writes need matrix).
  // `files` is intentionally excluded — list/browse needs matrix can_read or
  // dedicated assertFileReadable / recordFiles (parent) paths.
  if (
    action === 'read' &&
    (entity === 'users' || entity === 'roles' || entity === 'location')
  ) {
    return me
  }

  // User profile: any authenticated user may update their own record.
  if (action === 'update' && isUsersAssetCollection(entity)) {
    const recordId = String(options?.recordId || '').trim()
    if (recordId && (await userRecordMatchesMe(me, recordId))) return me
    throw new Error(`Permission denied: ${action} on ${entity}`)
  }

  const flags = await loadPermissionFlags(me.roleId, entity)
  const allowed = flags
    ? isFilePermissionAction(action)
      ? fileActionAllowed(flags, action)
      : action === 'create'
        ? flags.canCreate
        : action === 'read'
          ? flags.canRead
          : action === 'update'
            ? flags.canUpdate
            : action === 'delete'
              ? flags.canDelete
              : action === 'import'
                ? flags.canImport
                : flags.canExport
    : false

  if (!allowed) {
    // Internal M2M junctions (profile_equipment, …) are hidden from the role
    // matrix. Allow **read** when the parent object is readable so Profile.equipment
    // and similar catalog filters work without impersonation.
    if (
      action === 'read' &&
      (await canReadInternalM2mJunctionViaParent(me, entity))
    ) {
      return me
    }
    throw new Error(`Permission denied: ${action} on ${entity}`)
  }
  return me
}

/**
 * True when `entity` is an internal M2M junction and the caller may read at
 * least one declared parent (`meta.one_collection` / owning entity).
 * Uses matrix flags only (no recursive assertMeEntityPermission) so a bad
 * parent graph cannot stack-overflow.
 */
async function canReadInternalM2mJunctionViaParent(
  me: MeUser,
  entityApiName: string,
): Promise<boolean> {
  const parents = await m2mParentApiNamesForInternalJunction(entityApiName)
  for (const parent of parents) {
    if (!parent || parent === entityApiName) continue
    if (
      parent === 'users' ||
      parent === 'roles' ||
      parent === 'location'
    ) {
      return true
    }
    if (ROLE_PERMISSION_EXCLUDED_ENTITIES.has(parent)) continue
    const flags = await loadPermissionFlags(me.roleId, parent)
    if (flags?.canRead) return true
  }
  return false
}

async function m2mParentApiNamesForInternalJunction(
  junctionApiName: string,
): Promise<string[]> {
  const key = String(junctionApiName || '').trim()
  if (!key) return []
  const rows = await query<{ parent_api: string }>(
    `SELECT DISTINCT parent_api
     FROM (
       SELECT NULLIF(TRIM(r.meta->>'one_collection'), '') AS parent_api
       FROM public.entities e
       JOIN public.relations r
         ON r.junction_entity_id = e.id
         OR lower(COALESCE(r.meta->>'many_collection', '')) = lower(e.api_name)
       WHERE e.deleted_at IS NULL
         AND e.api_name = $1
         AND COALESCE((e.backend_config->>'internal')::boolean, false) = true
         AND upper(COALESCE(r.kind, '')) = 'M2M'
       UNION ALL
       SELECT pe.api_name AS parent_api
       FROM public.entities e
       JOIN public.relations r ON r.junction_entity_id = e.id
       JOIN public.entities pe
         ON pe.id = r.entity_id AND pe.deleted_at IS NULL
       WHERE e.deleted_at IS NULL
         AND e.api_name = $1
         AND COALESCE((e.backend_config->>'internal')::boolean, false) = true
         AND upper(COALESCE(r.kind, '')) = 'M2M'
     ) t
     WHERE parent_api IS NOT NULL
       AND parent_api <> $1`,
    [key],
  )
  const out: string[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const parent = String(row.parent_api || '').trim()
    if (!parent || seen.has(parent)) continue
    seen.add(parent)
    out.push(parent)
  }
  return out
}

/**
 * Entities whose records `me` may read, or null when unrestricted (admin).
 * Mirrors assertMeEntityPermission: matrix can_read rows + picker assets.
 */
export async function readableEntityNames(me: MeUser): Promise<Set<string> | null> {
  if (me.adminAccess || me.roleAdminAccess) return null
  const out = new Set<string>(['users', 'roles', 'location'])
  const roleRef = String(me.roleId || '').trim()
  if (!roleRef) return out
  const rows = await query<{ entity_api_name: string }>(
    `SELECT p.entity_api_name
     FROM public.app_roles r
     JOIN public.role_permissions p ON p.role_id = r.id
     WHERE (r.backend_role_id = $1 OR r.id::text = $1)
       AND p.can_read = true`,
    [roleRef],
  )
  for (const row of rows) {
    if (!ROLE_PERMISSION_EXCLUDED_ENTITIES.has(row.entity_api_name)) {
      out.add(row.entity_api_name)
    }
  }
  // Internal M2M junctions readable via parent (same rule as assertMeEntityPermission).
  if (out.size > 0) {
    const junctions = await query<{ junction_api: string; parent_api: string }>(
      `SELECT e.api_name AS junction_api,
              COALESCE(
                NULLIF(TRIM(r.meta->>'one_collection'), ''),
                pe.api_name
              ) AS parent_api
       FROM public.entities e
       JOIN public.relations r
         ON r.junction_entity_id = e.id
         OR lower(COALESCE(r.meta->>'many_collection', '')) = lower(e.api_name)
       LEFT JOIN public.entities pe
         ON pe.id = r.entity_id AND pe.deleted_at IS NULL
       WHERE e.deleted_at IS NULL
         AND COALESCE((e.backend_config->>'internal')::boolean, false) = true
         AND upper(COALESCE(r.kind, '')) = 'M2M'`,
    )
    for (const row of junctions) {
      const junction = String(row.junction_api || '').trim()
      const parent = String(row.parent_api || '').trim()
      if (junction && parent && out.has(parent)) out.add(junction)
    }
  }
  return out
}

/**
 * Schema visibility for non-admins: readable entities plus the metadata of
 * entities they reference (M2O targets need display templates / pickers).
 * Returns null when unrestricted (admin).
 */
export async function visibleSchemaEntityNames(me: MeUser): Promise<Set<string> | null> {
  const readable = await readableEntityNames(me)
  if (!readable) return null
  const related = await query<{ api_name: string }>(
    `SELECT DISTINCT target.api_name
     FROM public.relations r
     JOIN public.entities src ON src.id = r.entity_id
     JOIN public.entities target
       ON target.id = r.related_entity_id OR target.id = r.junction_entity_id
       OR target.id = ANY(COALESCE(r.allowed_entity_ids, '{}'::uuid[]))
     WHERE src.api_name = ANY($1::text[])
       AND src.deleted_at IS NULL
       AND target.deleted_at IS NULL
       AND upper(COALESCE(target.backend_target, '')) <> 'PLATFORM'
       AND COALESCE((target.backend_config->>'internal')::boolean, false) = false
       AND NOT (target.api_name = ANY($2::text[]))`,
    [[...readable], excludedEntityNames()],
  )
  const visible = new Set(readable)
  for (const row of related) visible.add(row.api_name)
  return visible
}

/**
 * Enforce collection CRUD for the authenticated user.
 * Admins bypass. Missing permission row = deny.
 */
export async function assertEntityPermission(
  ctx:
    | {
        authorization: string | null
        rolePreview?: string | null
      }
    | undefined,
  entityApiName: string,
  action: PermissionAction,
  options?: EntityPermissionOptions,
): Promise<MeUser> {
  const me = await fetchMe({ authorization: ctx?.authorization ?? null })
  const effective = await applyRolePreview(me, ctx?.rolePreview)
  const withRegion = await applyLocationContext(effective)
  return assertMeEntityPermission(withRegion, entityApiName, action, options)
}

/** Entities list for permission matrix UI (excludes PLATFORM / system objects). */
export async function listPermissionEntities(): Promise<
  Array<{ apiName: string; label: string; hidden: boolean }>
> {
  const excluded = excludedEntityNames()
  const rows = await query<{
    api_name: string
    label: string
    hidden: boolean
  }>(
    `SELECT api_name, label, hidden
     FROM public.entities
     WHERE deleted_at IS NULL
       AND upper(COALESCE(backend_target, '')) <> 'PLATFORM'
       AND NOT (api_name = ANY($1::text[]))
       AND COALESCE((backend_config->>'internal')::boolean, false) = false
     ORDER BY label ASC, api_name ASC`,
    [excluded],
  )
  return rows.map((row) => ({
    apiName: row.api_name,
    label: row.label,
    hidden: Boolean(row.hidden),
  }))
}
