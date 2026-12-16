import { describe, expect, it, vi, afterEach } from 'vitest'
import { fieldDefaultValue } from '@/core/entityLayoutUtils'
import type { FieldDefinition, LayoutFieldMetadata } from '@/interfaces'

describe('fieldDefaultValue $NOW', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('resolves $NOW for date fields on create defaults', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 16, 14, 48, 0))

    const field: LayoutFieldMetadata = {
      id: '1',
      field: 'order_date',
      component: 'DatePicker',
      label: 'Order Date',
    }
    const definition: FieldDefinition = {
      collection: 'order',
      field: 'order_date',
      type: 'date',
      meta: { options: { default: '$NOW' } },
      schema: { default_value: '$NOW' },
    }

    expect(fieldDefaultValue(field, definition)).toBe('2026-12-16')
  })
})
