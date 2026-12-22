import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../services/orgSettingsService.js', () => ({
  getOrgSetting: vi.fn(async () => null),
  upsertOrgSetting: vi.fn(async () => undefined),
}))

import {
  mcpQueryMaxLimit,
  mcpRateLimitPerMinute,
  mcpSchemaWriteEnabled,
} from './limits.js'
import { invalidateMcpSettingsCache } from './settings.js'

const KEYS = [
  'MCP_SCHEMA_WRITE_ENABLED',
  'MCP_RATE_LIMIT_PER_MIN',
  'MCP_QUERY_MAX_LIMIT',
] as const

const saved: Record<string, string | undefined> = {}

afterEach(() => {
  invalidateMcpSettingsCache()
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key]
    else process.env[key] = saved[key]
    delete saved[key]
  }
})

function stash(key: (typeof KEYS)[number]): void {
  if (!(key in saved)) saved[key] = process.env[key]
}

describe('mcp limits', () => {
  it('defaults schema write off', async () => {
    stash('MCP_SCHEMA_WRITE_ENABLED')
    delete process.env.MCP_SCHEMA_WRITE_ENABLED
    await expect(mcpSchemaWriteEnabled()).resolves.toBe(false)
  })

  it('enables schema write when flagged', async () => {
    stash('MCP_SCHEMA_WRITE_ENABLED')
    process.env.MCP_SCHEMA_WRITE_ENABLED = 'true'
    await expect(mcpSchemaWriteEnabled()).resolves.toBe(true)
  })

  it('keeps schema write off when env is explicitly false', async () => {
    stash('MCP_SCHEMA_WRITE_ENABLED')
    process.env.MCP_SCHEMA_WRITE_ENABLED = 'false'
    await expect(mcpSchemaWriteEnabled()).resolves.toBe(false)
  })

  it('caps rate and query limits', () => {
    stash('MCP_RATE_LIMIT_PER_MIN')
    stash('MCP_QUERY_MAX_LIMIT')
    process.env.MCP_RATE_LIMIT_PER_MIN = '999999'
    process.env.MCP_QUERY_MAX_LIMIT = '0'
    expect(mcpRateLimitPerMinute()).toBe(10_000)
    expect(mcpQueryMaxLimit()).toBe(1)
  })
})
