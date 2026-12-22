import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isBackendUnavailableError,
  probeBackendHealth,
} from './backendAvailability'

vi.mock('@/core/graphql/filesProxy', () => ({
  bffBaseUrl: () => 'http://localhost:4000',
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('isBackendUnavailableError', () => {
  it('detects browser fetch failures', () => {
    expect(isBackendUnavailableError(new TypeError('Failed to fetch'))).toBe(
      true,
    )
    expect(isBackendUnavailableError(new Error('GraphQL HTTP 503'))).toBe(true)
    expect(isBackendUnavailableError(new Error('permission denied'))).toBe(
      false,
    )
  })
})

describe('probeBackendHealth', () => {
  it('reports available when /health is ok', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ok: true,
          environment: 'sandbox',
          maintenance: { enabled: true, freezeWrites: false, message: 'Hold' },
        }),
      }),
    )

    await expect(probeBackendHealth()).resolves.toEqual({
      available: true,
      reason: null,
      environment: 'sandbox',
      maintenance: {
        enabled: true,
        freezeWrites: false,
        message: 'Hold',
      },
    })
  })

  it('reports database when /health is down', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ ok: false, environment: 'production' }),
      }),
    )

    await expect(probeBackendHealth()).resolves.toMatchObject({
      available: false,
      reason: 'database',
    })
  })

  it('reports unreachable when the BFF cannot be contacted', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
    )

    await expect(probeBackendHealth()).resolves.toMatchObject({
      available: false,
      reason: 'unreachable',
    })
  })
})
