import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../services/orgSettingsService.js', () => ({
  getOrgSetting: vi.fn(async () => null),
  upsertOrgSetting: vi.fn(async () => undefined),
}))

vi.mock('../audit/configAuditService.js', () => ({
  recordConfigAudit: vi.fn(async () => undefined),
}))

import { getOrgSetting } from '../services/orgSettingsService.js'
import {
  getMcpSettings,
  invalidateMcpSettingsCache,
  McpSettingsLockedError,
  setMcpSettings,
} from './settings.js'

const KEYS = ['MCP_HTTP_ENABLED', 'MCP_SCHEMA_WRITE_ENABLED'] as const
const saved: Record<string, string | undefined> = {}

describe('mcp settings', () => {
  beforeEach(() => {
    invalidateMcpSettingsCache()
    vi.mocked(getOrgSetting).mockReset()
    vi.mocked(getOrgSetting).mockResolvedValue(null)
    for (const key of KEYS) {
      saved[key] = process.env[key]
      delete process.env[key]
    }
  })

  afterEach(() => {
    invalidateMcpSettingsCache()
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })

  it('defaults off when env and org setting are unset', async () => {
    await expect(getMcpSettings()).resolves.toMatchObject({
      httpEnabled: false,
      schemaWriteEnabled: false,
    })
  })

  it('uses org_settings when env is unset', async () => {
    vi.mocked(getOrgSetting).mockResolvedValue({
      httpEnabled: true,
      schemaWriteEnabled: true,
    })
    await expect(getMcpSettings()).resolves.toMatchObject({
      httpEnabled: true,
      schemaWriteEnabled: true,
    })
  })

  it('lets explicit env off win over org_settings', async () => {
    process.env.MCP_HTTP_ENABLED = 'false'
    process.env.MCP_SCHEMA_WRITE_ENABLED = 'false'
    vi.mocked(getOrgSetting).mockResolvedValue({
      httpEnabled: true,
      schemaWriteEnabled: true,
    })
    await expect(getMcpSettings()).resolves.toMatchObject({
      httpEnabled: false,
      schemaWriteEnabled: false,
      httpLockedOff: true,
      schemaWriteLockedOff: true,
    })
  })

  it('refuses Setup enable when env is locked off', async () => {
    process.env.MCP_HTTP_ENABLED = 'false'
    await expect(
      setMcpSettings(
        { id: 'admin-1' } as never,
        { httpEnabled: true },
      ),
    ).rejects.toBeInstanceOf(McpSettingsLockedError)
  })
})
