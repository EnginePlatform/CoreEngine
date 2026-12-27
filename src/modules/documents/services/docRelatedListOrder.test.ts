import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParentRelatedCollectionRef } from '@/modules/entities/services/collectionSchema'

const resolveRelatedListDataTableField = vi.fn()
const listParentRelatedCollections = vi.fn()

vi.mock('@/modules/config/utils/recordPageRelatedList', () => ({
  resolveRelatedListDataTableField: (...args: unknown[]) =>
    resolveRelatedListDataTableField(...args),
}))

vi.mock('@/modules/entities/services/collectionSchema', () => ({
  listParentRelatedCollections: (...args: unknown[]) =>
    listParentRelatedCollections(...args),
}))

import {
  clearRelatedListOrderCache,
  enrichRelatedFetchesWithOrderFields,
  relatedListOrderFromSettings,
  sortPayloadByRelatedListOrder,
  sortRowsByRelatedListOrder,
} from './docRelatedListOrder'

function worklistItemRef(): ParentRelatedCollectionRef {
  return {
    id: 'related-work_order_item-worklist',
    relatedCollection: 'work_order_item',
    relationKey: 'work_order_item_worklist',
    relation: {
      collection: 'work_order_item',
      field: 'worklist',
      related_collection: 'worklist',
    },
    isFilesJunction: false,
  }
}

describe('relatedListOrderFromSettings', () => {
  it('uses group-by first, then the related-list default sort', () => {
    expect(
      relatedListOrderFromSettings({
        groupBy: { field: 'allocation' },
        sort: { field: 'allocation', order: 1 },
      }),
    ).toEqual({
      levels: [{ field: 'allocation', order: 1 }],
    })
  })
})

describe('sortRowsByRelatedListOrder', () => {
  it('orders worklist items by allocation the same way as the related list', () => {
    const order = relatedListOrderFromSettings({
      sort: { field: 'allocation', order: 1 },
    })
    const sorted = sortRowsByRelatedListOrder(
      [
        { id: 'a', allocation: 1, item: 'Albumin' },
        { id: 'd', allocation: 4, item: 'Ferritin' },
        { id: 'c', allocation: 3, item: 'Albumin' },
        { id: 'b', allocation: 2, item: 'Amylase' },
      ],
      order,
    )
    expect(sorted.map((row) => row.allocation)).toEqual([1, 2, 3, 4])
  })
})

describe('sortPayloadByRelatedListOrder', () => {
  beforeEach(() => {
    clearRelatedListOrderCache()
    resolveRelatedListDataTableField.mockReset()
    listParentRelatedCollections.mockReset()
    resolveRelatedListDataTableField.mockResolvedValue({
      dataTable: {
        columns: [],
        sort: { field: 'allocation', order: 1 },
        groupBy: { field: 'allocation' },
      },
    })
    listParentRelatedCollections.mockImplementation(async (collection: string) => {
      if (collection === 'worklist') return [worklistItemRef()]
      return []
    })
  })

  it('reorders nested work order item rows to the related-list allocation order', async () => {
    const payload = {
      id: 'wl-1',
      work_order_item_worklist: [
        { id: 'a', allocation: 1 },
        { id: 'd', allocation: 4 },
        { id: 'c', allocation: 3 },
        { id: 'b', allocation: 2 },
      ],
    }

    await sortPayloadByRelatedListOrder('worklist', payload)

    expect(
      (payload.work_order_item_worklist as Array<{ allocation: number }>).map(
        (row) => row.allocation,
      ),
    ).toEqual([1, 2, 3, 4])
  })
})

describe('enrichRelatedFetchesWithOrderFields', () => {
  beforeEach(() => {
    clearRelatedListOrderCache()
    resolveRelatedListDataTableField.mockReset()
    resolveRelatedListDataTableField.mockResolvedValue({
      dataTable: {
        columns: [],
        sort: { field: 'allocation', order: 1 },
      },
    })
  })

  it('adds the related-list sort field to the document fetch plan', async () => {
    const fetches = [
      {
        relatedCollection: 'work_order_item',
        fields: ['id', 'name'],
        nestedFetches: [],
      },
    ]
    await enrichRelatedFetchesWithOrderFields('worklist', fetches)
    expect(fetches[0]?.fields).toEqual(['id', 'name', 'allocation'])
  })
})
