import { describe, expect, it } from 'vitest'
import {
  normalizeBulkUpdateValueMode,
  resolveBulkConstantValue,
} from './bulkUpdateFiltered.js'
import { BulkUpdateRelatedError } from './bulkUpdateRelated.js'

describe('bulkUpdateFiltered constant helpers', () => {
  it('normalizeBulkUpdateValueMode defaults to formula', () => {
    expect(normalizeBulkUpdateValueMode(undefined)).toBe('formula')
    expect(normalizeBulkUpdateValueMode('formula')).toBe('formula')
    expect(normalizeBulkUpdateValueMode('CONSTANT')).toBe('constant')
    expect(normalizeBulkUpdateValueMode('constant')).toBe('constant')
  })

  it('resolveBulkConstantValue keeps UUIDs and clears $NULL', () => {
    expect(
      resolveBulkConstantValue('849d8104-88f5-40da-8b7b-8b003a04d25d'),
    ).toBe('849d8104-88f5-40da-8b7b-8b003a04d25d')
    expect(resolveBulkConstantValue('$NULL')).toBeNull()
    expect(resolveBulkConstantValue('{{$NULL}}')).toBeNull()
  })

  it('resolveBulkConstantValue rejects empty', () => {
    expect(() => resolveBulkConstantValue('  ')).toThrow(BulkUpdateRelatedError)
  })
})
