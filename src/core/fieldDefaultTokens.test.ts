import { describe, expect, it, vi, afterEach } from 'vitest'
import { resolveFieldDefaultToken } from '@/core/fieldDefaultTokens'

describe('resolveFieldDefaultToken', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns non-string values unchanged', () => {
    expect(resolveFieldDefaultToken(12)).toBe(12)
    expect(resolveFieldDefaultToken(true)).toBe(true)
    expect(resolveFieldDefaultToken(null)).toBe(null)
  })

  it('resolves $NULL to null', () => {
    expect(resolveFieldDefaultToken('$NULL')).toBe(null)
    expect(resolveFieldDefaultToken('{{$NULL}}')).toBe(null)
  })

  it('resolves $NOW for date as YYYY-MM-DD', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 16, 14, 48, 0))
    expect(resolveFieldDefaultToken('$NOW', 'date')).toBe('2026-12-16')
  })

  it('resolves $NOW for timestamp / datetime as ISO', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-16T13:48:00.000Z'))
    expect(resolveFieldDefaultToken('$NOW', 'timestamp')).toBe(
      '2026-12-16T13:48:00.000Z',
    )
    expect(resolveFieldDefaultToken('{{$NOW}}', 'datetime')).toBe(
      '2026-12-16T13:48:00.000Z',
    )
  })

  it('leaves ordinary strings alone', () => {
    expect(resolveFieldDefaultToken('2020-01-01', 'date')).toBe('2020-01-01')
    expect(resolveFieldDefaultToken('hello')).toBe('hello')
  })
})
