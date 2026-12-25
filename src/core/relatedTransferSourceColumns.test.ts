import { describe, expect, it } from 'vitest'
import {
  defaultRelatedTransferSourceColumnHeader,
  normalizeRelatedTransferSourceColumnHeaders,
  pruneRelatedTransferSourceColumnHeaders,
  relatedTransferSourceColumnHeader,
} from './relatedTransferSourceColumns'

describe('defaultRelatedTransferSourceColumnHeader', () => {
  it('humanizes nested field paths', () => {
    expect(defaultRelatedTransferSourceColumnHeader('item.name')).toBe('Item / Name')
    expect(defaultRelatedTransferSourceColumnHeader('price')).toBe('Price')
  })
})

describe('relatedTransferSourceColumnHeader', () => {
  it('prefers a custom label over the default header', () => {
    expect(
      relatedTransferSourceColumnHeader('item.name', { 'item.name': 'Code' }),
    ).toBe('Code')
  })

  it('falls back when the custom label is blank', () => {
    expect(
      relatedTransferSourceColumnHeader('item.description', { 'item.description': '  ' }),
    ).toBe('Item / Description')
  })

  it('uses an explicit fallback before the default header', () => {
    expect(
      relatedTransferSourceColumnHeader('price', {}, 'Unit price'),
    ).toBe('Unit price')
  })
})

describe('normalizeRelatedTransferSourceColumnHeaders', () => {
  it('keeps string labels and drops invalid entries', () => {
    expect(
      normalizeRelatedTransferSourceColumnHeaders({
        'item.name': 'Code',
        price: 12,
        '': 'Nope',
      }),
    ).toEqual({ 'item.name': 'Code' })
  })
})

describe('pruneRelatedTransferSourceColumnHeaders', () => {
  it('keeps labels only for selected fields', () => {
    expect(
      pruneRelatedTransferSourceColumnHeaders(
        { 'item.name': 'Code', 'item.description': 'Description', price: 'Price' },
        ['item.name', 'price'],
      ),
    ).toEqual({ 'item.name': 'Code', price: 'Price' })
  })
})
