/**
 * Ops maintenance mode (org_settings key `ops.maintenance`).
 *
 * - enabled: non-admins cannot use the API (admin-only access)
 * - freezeWrites: block record/file/MCP writes and pause scheduled tasks
 */
import { getOrgSetting, upsertOrgSetting } from './orgSettingsService.js'

export const MAINTENANCE_SETTING_KEY = 'ops.maintenance'

export const MAINTENANCE_MODE_CODE = 'MAINTENANCE_MODE'
export const MAINTENANCE_WRITES_FROZEN_CODE = 'MAINTENANCE_WRITES_FROZEN'

export type MaintenanceState = {
  enabled: boolean
  freezeWrites: boolean
  message: string
  updatedAt: string | null
  updatedBy: string | null
}

export class MaintenanceModeError extends Error {
  readonly code: string
  readonly statusCode: number

  constructor(code: string, message: string, statusCode = 503) {
    super(message)
    this.name = 'MaintenanceModeError'
    this.code = code
    this.statusCode = statusCode
  }
}

const DEFAULT_STATE: MaintenanceState = {
  enabled: false,
  freezeWrites: false,
  message: '',
  updatedAt: null,
  updatedBy: null,
}

let cache: { at: number; state: MaintenanceState } | null = null
const CACHE_MS = 2_000

export function normalizeMaintenanceState(raw: unknown): MaintenanceState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_STATE }
  }
  const value = raw as Record<string, unknown>
  return {
    enabled: Boolean(value.enabled),
    freezeWrites: Boolean(value.freezeWrites),
    message: typeof value.message === 'string' ? value.message.trim() : '',
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
    updatedBy: typeof value.updatedBy === 'string' ? value.updatedBy : null,
  }
}

export function invalidateMaintenanceCache(): void {
  cache = null
}

async function loadMaintenanceState(): Promise<MaintenanceState> {
  const raw = await getOrgSetting(MAINTENANCE_SETTING_KEY)
  const state = normalizeMaintenanceState(raw)
  cache = { at: Date.now(), state }
  return state
}

export async function getMaintenanceState(): Promise<MaintenanceState> {
  const now = Date.now()
  if (cache && now - cache.at < CACHE_MS) return cache.state
  try {
    return await loadMaintenanceState()
  } catch {
    return cache?.state ?? { ...DEFAULT_STATE }
  }
}

export async function setMaintenanceState(input: {
  enabled: boolean
  freezeWrites: boolean
  message?: string
  updatedBy?: string | null
}): Promise<MaintenanceState> {
  const next: MaintenanceState = {
    enabled: Boolean(input.enabled),
    freezeWrites: Boolean(input.freezeWrites),
    message: String(input.message ?? '').trim(),
    updatedAt: new Date().toISOString(),
    updatedBy: input.updatedBy ?? null,
  }
  // freezeWrites implies enabled — no silent write freeze while the app looks open.
  if (next.freezeWrites) next.enabled = true
  await upsertOrgSetting(MAINTENANCE_SETTING_KEY, next)
  invalidateMaintenanceCache()
  cache = { at: Date.now(), state: next }
  return next
}

export async function assertMaintenanceAllowsUser(me: {
  adminAccess?: boolean
  roleAdminAccess?: boolean
}): Promise<MaintenanceState> {
  const state = await getMaintenanceState()
  if (!state.enabled) return state
  if (me.adminAccess || me.roleAdminAccess) return state
  throw new MaintenanceModeError(
    MAINTENANCE_MODE_CODE,
    state.message ||
      'The application is in maintenance mode. Only administrators can sign in.',
    503,
  )
}

export async function assertMaintenanceAllowsWrites(): Promise<void> {
  let state: MaintenanceState
  try {
    const now = Date.now()
    state =
      cache && now - cache.at < CACHE_MS
        ? cache.state
        : await loadMaintenanceState()
  } catch {
    throw new MaintenanceModeError(
      MAINTENANCE_WRITES_FROZEN_CODE,
      'Writes are frozen because maintenance state could not be read. Try again after the database recovers.',
      503,
    )
  }
  if (!state.freezeWrites) return
  throw new MaintenanceModeError(
    MAINTENANCE_WRITES_FROZEN_CODE,
    state.message ||
      'Writes are frozen for maintenance (backup / restore). Try again after an administrator turns freeze off.',
    503,
  )
}

export function maintenancePublicView(state: MaintenanceState): {
  enabled: boolean
  freezeWrites: boolean
  message: string
} {
  return {
    enabled: state.enabled,
    freezeWrites: state.freezeWrites,
    message: state.message,
  }
}
