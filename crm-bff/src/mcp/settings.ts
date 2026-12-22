/**
 * MCP HTTP / schema-write flags.
 * Operator env is the kill switch when explicitly off; otherwise org_settings
 * (`ops.mcp`) is the Setup toggle and is shared across BFF replicas.
 */
import type { MeUser } from '../adapters/usersAdapter.js'
import { recordConfigAudit } from '../audit/configAuditService.js'
import { getOrgSetting, upsertOrgSetting } from '../services/orgSettingsService.js'

export const MCP_SETTING_KEY = 'ops.mcp'

export type McpSettings = {
  httpEnabled: boolean
  schemaWriteEnabled: boolean
  endpoint: string
  httpLockedOff: boolean
  schemaWriteLockedOff: boolean
}

type StoredMcpSettings = {
  httpEnabled?: boolean
  schemaWriteEnabled?: boolean
}

const CACHE_MS = 2_000
let cache: { at: number; stored: StoredMcpSettings } | null = null

function envRaw(name: string): string | null {
  const raw = process.env[name]
  if (raw == null) return null
  const trimmed = String(raw).trim()
  return trimmed === '' ? null : trimmed
}

function envTruthy(name: string, defaultValue = false): boolean {
  const raw = envRaw(name)
  if (raw == null) return defaultValue
  return /^(1|true|yes|on)$/i.test(raw)
}

export function envExplicitlyOff(name: string): boolean {
  const raw = envRaw(name)
  if (raw == null) return false
  return /^(0|false|no|off)$/i.test(raw)
}

function asStored(raw: unknown): StoredMcpSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const row = raw as Record<string, unknown>
  const stored: StoredMcpSettings = {}
  if (typeof row.httpEnabled === 'boolean') stored.httpEnabled = row.httpEnabled
  if (typeof row.schemaWriteEnabled === 'boolean') {
    stored.schemaWriteEnabled = row.schemaWriteEnabled
  }
  return stored
}

async function loadStored(): Promise<StoredMcpSettings> {
  const now = Date.now()
  if (cache && now - cache.at < CACHE_MS) return cache.stored
  try {
    const stored = asStored(await getOrgSetting(MCP_SETTING_KEY))
    cache = { at: now, stored }
    return stored
  } catch {
    return cache?.stored ?? {}
  }
}

export function invalidateMcpSettingsCache(): void {
  cache = null
}

function effectiveFlag(
  envName: string,
  stored: boolean | undefined,
): boolean {
  if (envExplicitlyOff(envName)) return false
  if (typeof stored === 'boolean') return stored
  return envTruthy(envName, false)
}

export async function getMcpSettings(
  port = Number(process.env.PORT || 4000),
): Promise<McpSettings> {
  const stored = await loadStored()
  return {
    httpEnabled: effectiveFlag('MCP_HTTP_ENABLED', stored.httpEnabled),
    schemaWriteEnabled: effectiveFlag(
      'MCP_SCHEMA_WRITE_ENABLED',
      stored.schemaWriteEnabled,
    ),
    endpoint: `http://127.0.0.1:${port}/api/v1/mcp`,
    httpLockedOff: envExplicitlyOff('MCP_HTTP_ENABLED'),
    schemaWriteLockedOff: envExplicitlyOff('MCP_SCHEMA_WRITE_ENABLED'),
  }
}

export async function isMcpHttpEnabled(): Promise<boolean> {
  return (await getMcpSettings()).httpEnabled
}

export async function isMcpSchemaWriteEnabled(): Promise<boolean> {
  return (await getMcpSettings()).schemaWriteEnabled
}

export class McpSettingsLockedError extends Error {
  readonly statusCode = 409
  constructor(message: string) {
    super(message)
    this.name = 'McpSettingsLockedError'
  }
}

export async function setMcpSettings(
  me: MeUser,
  patch: { httpEnabled?: boolean; schemaWriteEnabled?: boolean },
): Promise<McpSettings> {
  if (patch.httpEnabled === true && envExplicitlyOff('MCP_HTTP_ENABLED')) {
    throw new McpSettingsLockedError(
      'MCP HTTP is locked off by MCP_HTTP_ENABLED. Unset or enable the env flag to allow Setup.',
    )
  }
  if (
    patch.schemaWriteEnabled === true &&
    envExplicitlyOff('MCP_SCHEMA_WRITE_ENABLED')
  ) {
    throw new McpSettingsLockedError(
      'MCP schema writes are locked off by MCP_SCHEMA_WRITE_ENABLED. Unset or enable the env flag to allow Setup.',
    )
  }

  const current = asStored(await getOrgSetting(MCP_SETTING_KEY).catch(() => null))
  const next: StoredMcpSettings = { ...current }
  if (typeof patch.httpEnabled === 'boolean') next.httpEnabled = patch.httpEnabled
  if (typeof patch.schemaWriteEnabled === 'boolean') {
    next.schemaWriteEnabled = patch.schemaWriteEnabled
  }

  await upsertOrgSetting(MCP_SETTING_KEY, next)
  invalidateMcpSettingsCache()
  cache = { at: Date.now(), stored: next }

  await recordConfigAudit(me, {
    action: 'UPDATE',
    resourceType: 'other',
    resourceKey: 'mcp_settings',
    summary: `MCP settings ${Object.entries(next)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ')}`,
    after: next,
  })

  return getMcpSettings()
}
