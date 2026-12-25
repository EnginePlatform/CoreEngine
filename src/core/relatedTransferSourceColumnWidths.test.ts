import { beforeEach, describe, expect, it } from 'vitest'
import {
  loadRelatedTransferSourceColumnWidths,
  normalizeRelatedTransferSourceColumnWidths,
  relatedTransferSourceColumnWidthStorageKey,
  saveRelatedTransferSourceColumnWidths,
} from './relatedTransferSourceColumnWidths'

describe('relatedTransferSourceColumnWidthStorageKey', () => {
  it('scopes widths by source and target collection', () => {
    expect(relatedTransferSourceColumnWidthStorageKey('item_price', 'order_item')).toBe(
      'coreengine.batchInsert.sourceColumnWidths.item_price:order_item',
    )
  })

  it('returns an empty key when the source collection is missing', () => {
    expect(relatedTransferSourceColumnWidthStorageKey('  ', 'order_item')).toBe('')
  })
})

describe('normalizeRelatedTransferSourceColumnWidths', () => {
  it('keeps pixel widths and drops invalid entries', () => {
    expect(
      normalizeRelatedTransferSourceColumnWidths({
        'item.code': 176,
        price: '88px',
        tiny: 12,
        blank: 'nope',
      }),
    ).toEqual({
      'item.code': 176,
      price: 88,
    })
  })
})

describe('relatedTransferSourceColumnWidths storage', () => {
  const key = relatedTransferSourceColumnWidthStorageKey('item_price', 'order_item')

  beforeEach(() => {
    localStorage.clear()
  })

  it('round-trips widths and table width', () => {
    saveRelatedTransferSourceColumnWidths(key, {
      widths: { 'item.code': 180, price: 96 },
      tableWidth: 640,
    })
    expect(loadRelatedTransferSourceColumnWidths(key)).toEqual({
      widths: { 'item.code': 180, price: 96 },
      tableWidth: 640,
    })
  })

  it('returns empty widths for missing or corrupt storage', () => {
    expect(loadRelatedTransferSourceColumnWidths(key)).toEqual({ widths: {} })
    localStorage.setItem(key, '{')
    expect(loadRelatedTransferSourceColumnWidths(key)).toEqual({ widths: {} })
  })
})
