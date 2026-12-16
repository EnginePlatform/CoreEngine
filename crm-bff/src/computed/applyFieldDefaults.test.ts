import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./fieldMeta.js', () => ({
  loadEntityFieldMeta: vi.fn(),
}))

import { loadEntityFieldMeta } from './fieldMeta.js'
import {
  applyFieldDefaultsOnCreate,
  resolveFieldDefaultToken,
} from './applyFieldDefaults.js'

describe('resolveFieldDefaultToken', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('resolves $NULL', () => {
    expect(resolveFieldDefaultToken('$NULL')).toBe(null)
  })

  it('resolves $NOW for DATE as local YYYY-MM-DD', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 16, 14, 48, 0))
    expect(resolveFieldDefaultToken('$NOW', 'DATE')).toBe('2026-12-16')
  })

  it('resolves $NOW for DATETIME as ISO', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-16T13:48:00.000Z'))
    expect(resolveFieldDefaultToken('$NOW', 'DATETIME')).toBe(
      '2026-12-16T13:48:00.000Z',
    )
  })
})

describe('applyFieldDefaultsOnCreate', () => {
  beforeEach(() => {
    vi.mocked(loadEntityFieldMeta).mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('fills missing $NOW date default on create', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 16, 14, 48, 0))
    vi.mocked(loadEntityFieldMeta).mockResolvedValue([
      {
        id: '1',
        apiName: 'order_date',
        fieldType: 'DATE',
        interface: 'datetime',
        readonly: false,
        options: { default: '$NOW' },
      },
    ])

    const result = await applyFieldDefaultsOnCreate('order', { name: 'A' })
    expect(result).toEqual({
      name: 'A',
      order_date: '2026-12-16',
    })
  })

  it('does not override provided values', async () => {
    vi.mocked(loadEntityFieldMeta).mockResolvedValue([
      {
        id: '1',
        apiName: 'order_date',
        fieldType: 'DATE',
        interface: 'datetime',
        readonly: false,
        options: { default: '$NOW' },
      },
    ])

    const result = await applyFieldDefaultsOnCreate('order', {
      order_date: '2020-01-01',
    })
    expect(result).toEqual({ order_date: '2020-01-01' })
  })
})
