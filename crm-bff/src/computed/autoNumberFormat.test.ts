import { describe, expect, it } from 'vitest'
import {
  formatAutoNumber,
  inferSequenceFromAutoNumber,
} from './autoNumberFormat.js'

describe('formatAutoNumber', () => {
  const fixed = new Date('2026-03-15T12:00:00Z')

  it('pads sequence tokens', () => {
    expect(formatAutoNumber('{0000}', 7, fixed)).toBe('0007')
    expect(formatAutoNumber('{0}', 42, fixed)).toBe('42')
  })

  it('substitutes date tokens', () => {
    expect(formatAutoNumber('{YYYY}{MM}{DD}-{000}', 3, fixed)).toBe(
      '20260315-003',
    )
  })

  it('substitutes {LOC} with location code', () => {
    expect(
      formatAutoNumber('{LOC}-{00000}', 1, fixed, { locationCode: 'ML' }),
    ).toBe('ML-00001')
    expect(
      formatAutoNumber('{loc}{0000}', 12, fixed, { locationCode: 'rm' }),
    ).toBe('rm0012')
  })

  it('leaves empty string when location code missing', () => {
    expect(formatAutoNumber('{LOC}-{0000}', 1, fixed)).toBe('-0001')
    expect(
      formatAutoNumber('{LOC}-{0000}', 1, fixed, { locationCode: '  ' }),
    ).toBe('-0001')
  })
})

describe('inferSequenceFromAutoNumber', () => {
  it('reads padded numeric names', () => {
    expect(inferSequenceFromAutoNumber('{0000}', '0160')).toBe(160)
    expect(inferSequenceFromAutoNumber('{0}', '42')).toBe(42)
  })

  it('reads sequences with location and date tokens', () => {
    expect(inferSequenceFromAutoNumber('{LOC}-{00000}', 'ML-00007')).toBe(7)
    expect(inferSequenceFromAutoNumber('{YYYY}{MM}{DD}-{000}', '20260315-003')).toBe(
      3,
    )
  })

  it('returns null when the value does not match the format', () => {
    expect(inferSequenceFromAutoNumber('{0000}', 'CC-GLU')).toBeNull()
    expect(inferSequenceFromAutoNumber('{0000}', '')).toBeNull()
  })
})
