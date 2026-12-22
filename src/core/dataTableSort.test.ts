import { describe, expect, it } from 'vitest'
import {
  dataTableSortLevels,
  formatDataTableSortFields,
  normalizeDataTableSort,
  omitDataTableSortField,
} from './dataTableSort'

describe('normalizeDataTableSort', () => {
  it('keeps a single-field sort', () => {
    expect(normalizeDataTableSort({ field: 'name', order: 1 })).toEqual({
      field: 'name',
      order: 1,
    })
  })

  it('keeps up to two then-by fields and drops duplicates', () => {
    expect(
      normalizeDataTableSort({
        field: 'item',
        order: 1,
        then: [
          { field: 'parameter_sort', order: 1 },
          { field: 'item', order: -1 },
          { field: 'parameter', order: -1 },
          { field: 'result', order: 1 },
        ],
      }),
    ).toEqual({
      field: 'item',
      order: 1,
      then: [
        { field: 'parameter_sort', order: 1 },
        { field: 'parameter', order: -1 },
      ],
    })
  })
})

describe('omitDataTableSortField', () => {
  it('promotes the next then-by field when the primary is removed', () => {
    expect(
      omitDataTableSortField(
        {
          field: 'item',
          order: 1,
          then: [
            { field: 'parameter_sort', order: -1 },
            { field: 'parameter', order: 1 },
          ],
        },
        'item',
      ),
    ).toEqual({
      field: 'parameter_sort',
      order: -1,
      then: [{ field: 'parameter', order: 1 }],
    })
  })
})

describe('dataTableSortLevels', () => {
  it('lists primary and then-by fields', () => {
    expect(
      formatDataTableSortFields({
        field: 'item',
        order: 1,
        then: [{ field: 'parameter_sort', order: 1 }],
      }),
    ).toBe('item, parameter_sort')
    expect(
      dataTableSortLevels({
        field: 'item',
        order: 1,
        then: [{ field: 'parameter_sort', order: -1 }],
      }),
    ).toEqual([
      { field: 'item', order: 1 },
      { field: 'parameter_sort', order: -1 },
    ])
  })
})
