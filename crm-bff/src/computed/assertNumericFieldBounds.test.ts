import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('./fieldMeta.js', () => ({
  loadEntityFieldMeta: vi.fn(),
}))

import { loadEntityFieldMeta } from './fieldMeta.js'
import {
  assertNumericFieldBounds,
  assertValueWithinNumericBounds,
} from './assertNumericFieldBounds.js'

describe('assertNumericFieldBounds', () => {
  beforeEach(() => {
    vi.mocked(loadEntityFieldMeta).mockReset()
  })

  it('allows values within bounds', () => {
    expect(() =>
      assertValueWithinNumericBounds('age', 10, 0, 120),
    ).not.toThrow()
  })

  it('rejects below min and above max', () => {
    expect(() => assertValueWithinNumericBounds('age', -1, 0, 120)).toThrow(
      /below minimum/,
    )
    expect(() => assertValueWithinNumericBounds('age', 121, 0, 120)).toThrow(
      /exceeds maximum/,
    )
  })

  it('skips non-numeric types and fields without bounds', async () => {
    vi.mocked(loadEntityFieldMeta).mockResolvedValue([
      {
        id: '1',
        apiName: 'title',
        fieldType: 'STRING',
        interface: 'input',
        readonly: false,
        options: { min: 1, max: 2 },
      },
      {
        id: '2',
        apiName: 'amount',
        fieldType: 'FLOAT',
        interface: 'input',
        readonly: false,
        options: {},
      },
    ])
    await expect(
      assertNumericFieldBounds('item', { title: 'x', amount: 999 }),
    ).resolves.toBeUndefined()
  })

  it('enforces min/max on INTEGER and FLOAT patch keys', async () => {
    vi.mocked(loadEntityFieldMeta).mockResolvedValue([
      {
        id: '1',
        apiName: 'qty',
        fieldType: 'INTEGER',
        interface: 'input',
        readonly: false,
        options: { min: 1, max: 10 },
      },
      {
        id: '2',
        apiName: 'price',
        fieldType: 'FLOAT',
        interface: 'currency',
        readonly: false,
        options: { min: 0, max: 100.5 },
      },
    ])
    await expect(
      assertNumericFieldBounds('item', { qty: 0 }),
    ).rejects.toThrow(/qty/)
    await expect(
      assertNumericFieldBounds('item', { price: 100.6 }),
    ).rejects.toThrow(/price/)
    await expect(
      assertNumericFieldBounds('item', { qty: 5, price: 50 }),
    ).resolves.toBeUndefined()
  })
})
