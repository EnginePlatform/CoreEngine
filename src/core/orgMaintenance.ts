import {
  readOrgSettingBridge,
  upsertOrgSettingBridge,
} from '@/core/graphql/orgSettingsApi'
import { bffBaseUrl } from '@/core/graphql/filesProxy'

export const MAINTENANCE_SETTING_KEY = 'ops.maintenance'

export interface OrgMaintenanceSettings {
  enabled: boolean
  freezeWrites: boolean
  message: string
  updatedAt: string | null
  updatedBy: string | null
}

export function defaultMaintenanceSettings(): OrgMaintenanceSettings {
  return {
    enabled: false,
    freezeWrites: false,
    message: '',
    updatedAt: null,
    updatedBy: null,
  }
}

export function normalizeMaintenanceSettings(raw: unknown): OrgMaintenanceSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaultMaintenanceSettings()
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

export async function loadMaintenanceSettings(): Promise<OrgMaintenanceSettings> {
  const raw = await readOrgSettingBridge(MAINTENANCE_SETTING_KEY)
  return normalizeMaintenanceSettings(raw)
}

export async function saveMaintenanceSettings(
  input: Pick<OrgMaintenanceSettings, 'enabled' | 'freezeWrites' | 'message'>,
): Promise<OrgMaintenanceSettings> {
  const normalized = normalizeMaintenanceSettings({
    ...input,
    updatedAt: new Date().toISOString(),
  })
  if (normalized.freezeWrites) normalized.enabled = true
  await upsertOrgSettingBridge(MAINTENANCE_SETTING_KEY, {
    enabled: normalized.enabled,
    freezeWrites: normalized.freezeWrites,
    message: normalized.message,
  })
  return loadMaintenanceSettings()
}

export type PublicMaintenanceStatus = {
  enabled: boolean
  freezeWrites: boolean
  message: string
}

/** Unauthenticated probe via BFF /health (for banners / EngineConsole). */
export async function fetchPublicMaintenanceStatus(): Promise<PublicMaintenanceStatus> {
  try {
    const response = await fetch(`${bffBaseUrl()}/health`)
    if (!response.ok) return { enabled: false, freezeWrites: false, message: '' }
    const body = (await response.json()) as {
      maintenance?: { enabled?: boolean; freezeWrites?: boolean; message?: string }
    }
    return {
      enabled: Boolean(body.maintenance?.enabled),
      freezeWrites: Boolean(body.maintenance?.freezeWrites),
      message: String(body.maintenance?.message || ''),
    }
  } catch {
    return { enabled: false, freezeWrites: false, message: '' }
  }
}
