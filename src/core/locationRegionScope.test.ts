import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearCurrentLocationRegionCache,
  currentLocationRegionFilter,
  listLocationLookupSearchFilter,
  mergeListFilterScope,
  resolveCurrentLocationRegionId,
  resolveSessionLocationId,
} from '@/core/locationRegionScope'

const currentUser = vi.fn()
const bridgeReadItem = vi.fn()

vi.mock('@/core/currentUser', () => ({
  currentUser: () => currentUser(),
}))

vi.mock('@/core/graphql/itemsBridge', () => ({
  bridgeReadItem: (...args: unknown[]) => bridgeReadItem(...args),
}))

describe('locationRegionScope', () => {
  beforeEach(() => {
    clearCurrentLocationRegionCache()
    currentUser.mockReset()
    bridgeReadItem.mockReset()
    currentUser.mockResolvedValue({
      currentLocationId: 'loc-como',
      locationId: 'loc-como',
      accessAllLocations: false,
    })
    bridgeReadItem.mockResolvedValue({
      id: 'loc-como',
      region: 'region-lombardy',
    })
  })

  it('prefers currentLocationId over home locationId', async () => {
    currentUser.mockResolvedValue({
      currentLocationId: 'loc-como',
      locationId: 'loc-milan',
      accessAllLocations: false,
    })
    await expect(resolveSessionLocationId()).resolves.toBe('loc-como')
  })

  it('uses home locationId when Access all locations leaves currentLocationId empty', async () => {
    currentUser.mockResolvedValue({
      currentLocationId: null,
      locationId: 'loc-como',
      accessAllLocations: true,
    })
    await expect(resolveSessionLocationId()).resolves.toBe('loc-como')
  })

  it('resolves the current Location Region id', async () => {
    await expect(resolveCurrentLocationRegionId()).resolves.toBe('region-lombardy')
    expect(bridgeReadItem).toHaveBeenCalledWith('location', 'loc-como', {
      fields: ['id', 'region'],
    })
  })

  it('reads nested Region ids from an expanded M2O payload', async () => {
    bridgeReadItem.mockResolvedValue({
      id: 'loc-como',
      region: { id: 'region-lombardy' },
    })
    await expect(resolveCurrentLocationRegionId()).resolves.toBe('region-lombardy')
  })

  it('builds a Location Region equals filter', async () => {
    await expect(currentLocationRegionFilter()).resolves.toEqual({
      region: { _eq: 'region-lombardy' },
    })
  })

  it('leaves search unscoped when the Location has no Region', async () => {
    bridgeReadItem.mockResolvedValue({ id: 'loc-default', region: null })
    await expect(currentLocationRegionFilter()).resolves.toBeNull()
  })

  it('does not constrain non-Location lookup fields', async () => {
    await expect(
      listLocationLookupSearchFilter({
        field: 'account',
        relatedCollection: 'account',
      }),
    ).resolves.toBeNull()
    expect(bridgeReadItem).not.toHaveBeenCalled()
  })

  it('scopes Location lookup fields', async () => {
    await expect(
      listLocationLookupSearchFilter({
        field: 'location_id',
        relatedCollection: 'location',
      }),
    ).resolves.toEqual({ region: { _eq: 'region-lombardy' } })
  })

  it('ANDs cascade and Region filters', () => {
    expect(
      mergeListFilterScope(
        { id: { _in: ['a'] } },
        { region: { _eq: 'region-lombardy' } },
      ),
    ).toEqual({
      _and: [{ id: { _in: ['a'] } }, { region: { _eq: 'region-lombardy' } }],
    })
  })
})
