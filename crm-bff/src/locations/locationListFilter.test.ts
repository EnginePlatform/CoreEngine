import { describe, expect, it } from 'vitest'
import {
  idsFromLocationListFilter,
  regionEqFromLocationListFilter,
} from './locationListFilter.js'

const REGION = '32454ac4-73b8-4ac8-af56-0e05505edc00'
const COMO = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const MILAN = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'

describe('location list filter', () => {
  it('reads a top-level region _eq', () => {
    expect(regionEqFromLocationListFilter({ region: { _eq: REGION } })).toBe(REGION)
  })

  it('reads region from nested _and', () => {
    expect(
      regionEqFromLocationListFilter({
        _and: [{ id: { _in: [COMO, MILAN] } }, { region: { _eq: REGION } }],
      }),
    ).toBe(REGION)
  })

  it('reads ids from nested _and with region', () => {
    expect(
      idsFromLocationListFilter({
        _and: [{ id: { _in: [COMO, MILAN] } }, { region: { _eq: REGION } }],
      }),
    ).toEqual([COMO, MILAN])
  })

  it('returns empty when the filter has no location ids', () => {
    expect(idsFromLocationListFilter({ region: { _eq: REGION } })).toEqual([])
  })

  it('returns null when Region is missing', () => {
    expect(regionEqFromLocationListFilter({ name: { _eq: 'Como' } })).toBeNull()
    expect(regionEqFromLocationListFilter(null)).toBeNull()
  })
})
