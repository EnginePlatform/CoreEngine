import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./orgSettingsService.js', () => ({
  getOrgSetting: vi.fn(),
  upsertOrgSetting: vi.fn(),
}))

import { getOrgSetting } from './orgSettingsService.js'
import {
  assertMaintenanceAllowsWrites,
  getMaintenanceState,
  invalidateMaintenanceCache,
  MAINTENANCE_WRITES_FROZEN_CODE,
} from './maintenanceMode.js'

describe('maintenanceMode', () => {
  beforeEach(() => {
    invalidateMaintenanceCache()
    vi.mocked(getOrgSetting).mockReset()
  })

  it('returns off when the setting is missing', async () => {
    vi.mocked(getOrgSetting).mockResolvedValue(null)
    await expect(getMaintenanceState()).resolves.toMatchObject({
      enabled: false,
      freezeWrites: false,
    })
  })

  it('treats a read error as frozen for writes', async () => {
    vi.mocked(getOrgSetting).mockRejectedValue(new Error('db down'))
    await expect(assertMaintenanceAllowsWrites()).rejects.toMatchObject({
      code: MAINTENANCE_WRITES_FROZEN_CODE,
    })
  })

  it('allows writes when freeze is off', async () => {
    vi.mocked(getOrgSetting).mockResolvedValue({
      enabled: false,
      freezeWrites: false,
    })
    await expect(assertMaintenanceAllowsWrites()).resolves.toBeUndefined()
  })
})
