import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION,
  DYNAMIC_FILTER_TOKEN_CURRENT_USER,
  isLocationLookupFilterField,
  isUserLookupFilterField,
  resolveDynamicFilterValue,
  resolveDynamicFilterValueForField,
} from '@/core/dynamicFilterValues'
import { buildListFilter } from '@/core/listFilterUtils'

const peekCachedCurrentUserId = vi.fn(() => 'user-1')
const peekCachedCurrentLocationId = vi.fn((): string | null => 'loc-1')
const currentUser = vi.fn(async () => ({ id: 'user-1' }))

vi.mock('@/core/currentUser', () => ({
  peekCachedCurrentUserId: () => peekCachedCurrentUserId(),
  peekCachedCurrentLocationId: () => peekCachedCurrentLocationId(),
  currentUser: () => currentUser(),
}))

describe('dynamic filter tokens', () => {
  beforeEach(() => {
    peekCachedCurrentUserId.mockReturnValue('user-1')
    peekCachedCurrentLocationId.mockReturnValue('loc-1')
  })

  it('detects Location lookup fields', () => {
    expect(isLocationLookupFilterField({ field: 'location_id' })).toBe(true)
    expect(
      isLocationLookupFilterField({
        field: 'order.location_id',
        relatedCollection: 'location',
      }),
    ).toBe(true)
    expect(
      isLocationLookupFilterField({
        field: 'account',
        relatedCollection: 'account',
      }),
    ).toBe(false)
  })

  it('detects Owner and other user lookup fields', () => {
    expect(isUserLookupFilterField({ field: 'owner_id' })).toBe(true)
    expect(
      isUserLookupFilterField({
        field: 'account.owner_id',
        relatedCollection: 'users',
      }),
    ).toBe(true)
    expect(
      isUserLookupFilterField({
        field: 'assigned_to',
        relatedCollection: 'users',
      }),
    ).toBe(true)
    expect(
      isUserLookupFilterField({
        field: 'account',
        relatedCollection: 'account',
      }),
    ).toBe(false)
  })

  it('resolves $CURRENT_LOCATION to the session location id', () => {
    expect(resolveDynamicFilterValue(DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION)).toBe(
      'loc-1',
    )
    expect(
      resolveDynamicFilterValueForField(
        DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION,
        'uuid',
      ),
    ).toBe('loc-1')
  })

  it('resolves $CURRENT_LOCATION to null when the session has no site', () => {
    peekCachedCurrentLocationId.mockReturnValue(null)
    expect(resolveDynamicFilterValue(DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION)).toBeNull()
  })

  it('builds a Location equals predicate from $CURRENT_LOCATION', () => {
    expect(
      buildListFilter(
        [
          {
            field: 'location_id',
            operator: '_eq',
            value: DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION,
            type: 'uuid',
          },
        ],
        'and',
      ),
    ).toEqual({ location_id: { _eq: 'loc-1' } })
  })

  it('drops $CURRENT_LOCATION when the session has no site', () => {
    peekCachedCurrentLocationId.mockReturnValue(null)
    expect(
      buildListFilter(
        [
          {
            field: 'location_id',
            operator: '_eq',
            value: DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION,
            type: 'uuid',
          },
          { field: 'name', operator: '_eq', value: 'Draft', type: 'string' },
        ],
        'and',
      ),
    ).toEqual({ name: { _eq: 'Draft' } })
  })

  it('still resolves $CURRENT_USER', () => {
    expect(resolveDynamicFilterValue(DYNAMIC_FILTER_TOKEN_CURRENT_USER)).toBe(
      'user-1',
    )
  })

  it('builds an Owner equals predicate from $CURRENT_USER', () => {
    expect(
      buildListFilter(
        [
          {
            field: 'owner_id',
            operator: '_eq',
            value: DYNAMIC_FILTER_TOKEN_CURRENT_USER,
            type: 'uuid',
          },
        ],
        'and',
      ),
    ).toEqual({ owner_id: { _eq: 'user-1' } })
  })
})
