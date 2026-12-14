/**
 * MCP HTTP / schema-write flags (process.env + optional repo-root .env persistence).
 * Setup → MCP can toggle at runtime without restarting the BFF.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { MeUser } from '../adapters/usersAdapter.js'
import { recordConfigAudit } from '../audit/configAuditService.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

function envTruthy(name: string, defaultValue = false): boolean {
  const raw = process.env[name]
  if (raw == null || String(raw).trim() === '') return defaultValue
  return /^(1|true|yes|on)$/i.test(String(raw).trim())
}

export type McpSettings = {
  httpEnabled: boolean
  schemaWriteEnabled: boolean
  endpoint: string
}

export function getMcpSettings(port = Number(process.env.PORT || 4000)): McpSettings {
  return {
    httpEnabled: envTruthy('MCP_HTTP_ENABLED', false),
    schemaWriteEnabled: envTruthy('MCP_SCHEMA_WRITE_ENABLED', false),
    endpoint: `http://127.0.0.1:${port}/api/v1/mcp`,
  }
}

export function isMcpHttpEnabled(): boolean {
  return getMcpSettings().httpEnabled
}

function upsertEnvFile(filePath: string, updates: Record<string, string>): void {
  if (!fs.existsSync(filePath)) return
  const content = fs.readFileSync(filePath, 'utf8')
  const lines = content.length ? content.split(/\r?\n/) : []
  const seen = new Set<string>()
  const next = lines.map((line) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return line
    const eq = trimmed.indexOf('=')
    if (eq <= 0) return line
    const key = trimmed.slice(0, eq).trim()
    if (!(key in updates)) return line
    seen.add(key)
    return `${key}=${updates[key]}`
  })
  for (const [key, value] of Object.entries(updates)) {
    if (seen.has(key)) continue
    next.push(`${key}=${value}`)
  }
  let text = next.join('\n')
  if (!text.endsWith('\n')) text += '\n'
  fs.writeFileSync(filePath, text)
}

export async function setMcpSettings(
  me: MeUser,
  patch: { httpEnabled?: boolean; schemaWriteEnabled?: boolean },
): Promise<McpSettings> {
  const updates: Record<string, string> = {}
  if (typeof patch.httpEnabled === 'boolean') {
    process.env.MCP_HTTP_ENABLED = patch.httpEnabled ? 'true' : 'false'
    updates.MCP_HTTP_ENABLED = process.env.MCP_HTTP_ENABLED
  }
  if (typeof patch.schemaWriteEnabled === 'boolean') {
    process.env.MCP_SCHEMA_WRITE_ENABLED = patch.schemaWriteEnabled ? 'true' : 'false'
    updates.MCP_SCHEMA_WRITE_ENABLED = process.env.MCP_SCHEMA_WRITE_ENABLED
  }

  if (Object.keys(updates).length) {
    // Persist for next boot when a host .env is present (no-op in immutable images).
    try {
      upsertEnvFile(path.join(repoRoot, '.env'), updates)
    } catch {
      /* ignore — runtime process.env still applies */
    }
    await recordConfigAudit(me, {
      action: 'UPDATE',
      resourceType: 'other',
      resourceKey: 'mcp_settings',
      summary: `MCP settings ${Object.entries(updates)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ')}`,
      after: updates,
    })
  }

  return getMcpSettings()
}
