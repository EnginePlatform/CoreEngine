import { describe, expect, it } from 'vitest'
import {
  parseUpsertByFields,
  uniqueGroupMatchesFields,
  upsertLookupValue,
} from './upsertBy.js'

describe('parseUpsertByFields', () => {
  it('splits composite unique keys and drops duplicates', () => {
    expect(parseUpsertByFields('item, parameter,item')).toEqual([
      'item',
      'parameter',
    ])
  })

  it('returns an empty list when by is omitted', () => {
    expect(parseUpsertByFields(null)).toEqual([])
    expect(parseUpsertByFields('')).toEqual([])
  })
})

describe('uniqueGroupMatchesFields', () => {
  it('matches a composite group regardless of field order', () => {
    expect(
      uniqueGroupMatchesFields(['item', 'parameter'], ['parameter', 'item']),
    ).toBe(true)
  })

  it('rejects a partial unique group', () => {
    expect(uniqueGroupMatchesFields(['item', 'parameter'], ['item'])).toBe(
      false,
    )
  })
})

describe('upsertLookupValue', () => {
  it('reads M2O ids and scalar values', () => {
    expect(upsertLookupValue({ id: 'abc' })).toBe('abc')
    expect(upsertLookupValue(' abc ')).toBe('abc')
    expect(upsertLookupValue(null)).toBe('')
  })
})
