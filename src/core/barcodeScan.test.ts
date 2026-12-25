import { describe, expect, it } from 'vitest'
import {
  barcodeLookupPathSegments,
  barcodeLookupRequestFields,
  buildBarcodeEqFilter,
  collectBarcodeSetFieldPaths,
  parseBarcodeBooleanLiteral,
  resolveBarcodeSetFields,
} from './barcodeScan'

describe('barcode lookup paths', () => {
  it('splits nested lookup paths', () => {
    expect(barcodeLookupPathSegments('item.specimen_id')).toEqual([
      'item',
      'specimen_id',
    ])
    expect(barcodeLookupPathSegments('  item . specimen_id ')).toEqual([
      'item',
      'specimen_id',
    ])
  })

  it('builds an _eq filter on a related path', () => {
    expect(buildBarcodeEqFilter('item.specimen_id', '0009003')).toEqual({
      'item.specimen_id': { _eq: '0009003' },
    })
  })

  it('coerces numeric nested lookup values', () => {
    expect(buildBarcodeEqFilter('item.specimen_id', '42', 'integer')).toEqual({
      'item.specimen_id': { _eq: 42 },
    })
  })

  it('requests nested hops for related lookup fields', () => {
    expect(barcodeLookupRequestFields('item.specimen_id')).toEqual([
      'id',
      'item',
      'item.specimen_id',
    ])
  })
})

describe('barcode setFields booleans', () => {
  it('parses True / False literals', () => {
    expect(parseBarcodeBooleanLiteral('True')).toBe(true)
    expect(parseBarcodeBooleanLiteral('FALSE')).toBe(false)
    expect(parseBarcodeBooleanLiteral('$TRUE')).toBe(true)
    expect(parseBarcodeBooleanLiteral('{{$FALSE}}')).toBe(false)
    expect(parseBarcodeBooleanLiteral('is_delivered')).toBeNull()
  })

  it('writes boolean true for is_delivered = True', () => {
    expect(
      resolveBarcodeSetFields({ is_delivered: 'True' }, '0012003'),
    ).toEqual({ is_delivered: true })
  })

  it('does not treat True as a record field path', () => {
    expect(collectBarcodeSetFieldPaths({ is_delivered: 'True' })).toEqual([
      'is_delivered',
    ])
  })
})
