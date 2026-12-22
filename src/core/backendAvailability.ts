import { bffBaseUrl } from '@/core/graphql/filesProxy'

export type BackendUnavailableReason = 'unreachable' | 'database'

export type PublicMaintenanceSnapshot = {
  enabled: boolean
  freezeWrites: boolean
  message: string
}

export type BackendHealthSnapshot = {
  available: boolean
  reason: BackendUnavailableReason | null
  environment: string | null
  maintenance: PublicMaintenanceSnapshot
}

const DEFAULT_MAINTENANCE: PublicMaintenanceSnapshot = {
  enabled: false,
  freezeWrites: false,
  message: '',
}

const DEFAULT_TIMEOUT_MS = 4000

function emptySnapshot(
  reason: BackendUnavailableReason,
): BackendHealthSnapshot {
  return {
    available: false,
    reason,
    environment: null,
    maintenance: { ...DEFAULT_MAINTENANCE },
  }
}

function maintenanceFromBody(body: {
  maintenance?: {
    enabled?: boolean
    freezeWrites?: boolean
    message?: string
  }
}): PublicMaintenanceSnapshot {
  return {
    enabled: Boolean(body.maintenance?.enabled),
    freezeWrites: Boolean(body.maintenance?.freezeWrites),
    message: String(body.maintenance?.message || ''),
  }
}

/** True for network / gateway / database-down failures, not ordinary app errors. */
export function isBackendUnavailableError(error: unknown): boolean {
  const message =
    error instanceof Error ? error.message : String(error ?? '')
  const name = error instanceof Error ? error.name : ''
  if (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    (name === 'TypeError' &&
      /failed to fetch|networkerror|load failed|fetch/i.test(message))
  ) {
    return true
  }
  return /failed to fetch|networkerror|econnrefused|econnreset|enotfound|err_connection|graphql http 50[234]|auth http 50[234]/i.test(
    message,
  )
}

export async function probeBackendHealth(
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<BackendHealthSnapshot> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${bffBaseUrl()}/health`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    const body = (await response.json().catch(() => null)) as {
      ok?: boolean
      environment?: string
      maintenance?: {
        enabled?: boolean
        freezeWrites?: boolean
        message?: string
      }
    } | null

    if (!response.ok || body?.ok === false) {
      return {
        available: false,
        reason: 'database',
        environment:
          typeof body?.environment === 'string' ? body.environment : null,
        maintenance: body ? maintenanceFromBody(body) : { ...DEFAULT_MAINTENANCE },
      }
    }

    return {
      available: true,
      reason: null,
      environment:
        typeof body?.environment === 'string' ? body.environment : null,
      maintenance: body ? maintenanceFromBody(body) : { ...DEFAULT_MAINTENANCE },
    }
  } catch {
    return emptySnapshot('unreachable')
  } finally {
    clearTimeout(timer)
  }
}
