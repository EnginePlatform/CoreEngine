import { describe, expect, it } from 'vitest'
import {
  asDateIso,
  asFiniteNumber,
  resolveActivateNewPricesParams,
  todayIso,
} from './activateNewPrices.js'

describe('activateNewPrices helpers', () => {
  it('asDateIso normalizes date strings and local DATE Dates', () => {
    expect(asDateIso('2026-04-01')).toBe('2026-04-01')
    expect(asDateIso('2026-04-01T00:00:00')).toBe('2026-04-01')
    // node-pg DATE → JS Date at local midnight; must not use UTC toISOString.
    expect(asDateIso(new Date(2026, 11, 16, 0, 0, 0))).toBe('2026-12-16')
    expect(asDateIso(null)).toBeNull()
    expect(asDateIso('')).toBeNull()
  })

  it('asFiniteNumber accepts numbers and numeric strings', () => {
    expect(asFiniteNumber(63.81)).toBe(63.81)
    expect(asFiniteNumber('57.43')).toBe(57.43)
    expect(asFiniteNumber('')).toBeNull()
    expect(asFiniteNumber(null)).toBeNull()
  })

  it('todayIso uses timezone calendar day', () => {
    const utc = todayIso('UTC', new Date('2026-04-01T01:00:00.000Z'))
    expect(utc).toBe('2026-04-01')
  })

  it('resolveActivateNewPricesParams applies defaults', () => {
    const resolved = resolveActivateNewPricesParams({})
    expect(resolved.priceGroupCollection).toBe('price_group')
    expect(resolved.itemPriceCollection).toBe('item_price')
    expect(resolved.activeGroupsOnly).toBe(true)
    expect(resolved.fields.activationDate).toBe('new_price_activation_date')
    expect(resolved.fields.newPrice).toBe('new_price')
    expect(resolved.fields.price).toBe('price')
  })
})
