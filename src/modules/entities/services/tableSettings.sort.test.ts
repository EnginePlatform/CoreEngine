import { describe, expect, it } from 'vitest'
import { buildDataTableSortFields, normalizeTableSettings } from './tableSettings'

const isValidField = (field: string) =>
  ['item', 'parameter_sort', 'parameter', 'result', 'name'].includes(field)

describe('normalizeTableSettings sort', () => {
  it('preserves then-by sort fields', () => {
    const normalized = normalizeTableSettings({
      columns: [{ field: 'item', header: 'Item' }],
      sort: {
        field: 'item',
        order: 1,
        then: [{ field: 'parameter_sort', order: -1 }],
      },
    })

    expect(normalized.sort).toEqual({
      field: 'item',
      order: 1,
      then: [{ field: 'parameter_sort', order: -1 }],
    })
  })
})

describe('buildDataTableSortFields', () => {
  it('applies group field, primary sort, then then-by fields', () => {
    expect(
      buildDataTableSortFields(
        { field: 'item' },
        {
          field: 'parameter_sort',
          order: 1,
          then: [{ field: 'parameter', order: -1 }],
        },
        isValidField,
      ),
    ).toEqual(['item', 'parameter_sort', '-parameter'])
  })

  it('keeps name-template expansion ahead of then-by fields', () => {
    expect(
      buildDataTableSortFields(
        null,
        {
          field: 'name,parameter',
          order: -1,
          then: [{ field: 'result', order: 1 }],
        },
        isValidField,
      ),
    ).toEqual(['-name', '-parameter', 'result'])
  })
})
