import { describe, expect, it } from 'vitest'
import { uniqueByFieldKey } from './listDocumentUniqueBy'

describe('uniqueByFieldKey', () => {
  it('returns null for empty values', () => {
    expect(uniqueByFieldKey(null)).toBeNull()
    expect(uniqueByFieldKey(undefined)).toBeNull()
    expect(uniqueByFieldKey('')).toBeNull()
    expect(uniqueByFieldKey('   ')).toBeNull()
    expect(uniqueByFieldKey(0)).toBeNull()
  })

  it('stringifies scalars', () => {
    expect(uniqueByFieldKey('abc')).toBe('abc')
    expect(uniqueByFieldKey(42)).toBe('42')
    expect(uniqueByFieldKey(true)).toBe('true')
  })

  it('extracts M2O / relation ids', () => {
    expect(uniqueByFieldKey({ id: 'spec-1' })).toBe('spec-1')
    expect(
      uniqueByFieldKey({ __crmValueType: 'm2o', id: 'spec-2', label: 'SERUM' }),
    ).toBe('spec-2')
    expect(uniqueByFieldKey({ value: 'spec-3', label: 'SERUM' })).toBe('spec-3')
  })
})
