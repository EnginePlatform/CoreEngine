import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn()
const loadReverseM2OChildren = vi.fn()

vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
}))
vi.mock('../adapters/records/relations.js', () => ({
  loadReverseM2OChildren: (...args: unknown[]) => loadReverseM2OChildren(...args),
}))

import {
  clearRelatedListOrderCache,
  relatedListOrderFromSettings,
  sortPayloadByRelatedListOrder,
  sortRowsByRelatedListOrder,
} from './docRelatedListOrder.js'

describe('relatedListOrderFromSettings', () => {
  it('reads allocation sort from a related DataTable config', () => {
    expect(
      relatedListOrderFromSettings({
        sort: { field: 'allocation', order: 1 },
        groupBy: { field: 'allocation' },
      }),
    ).toEqual({
      levels: [{ field: 'allocation', order: 1 }],
    })
  })
})

describe('sortRowsByRelatedListOrder', () => {
  it('orders worklist items by allocation', () => {
    const order = relatedListOrderFromSettings({
      sort: { field: 'allocation', order: 1 },
    })
    const sorted = sortRowsByRelatedListOrder(
      [
        { allocation: 1 },
        { allocation: 4 },
        { allocation: 3 },
        { allocation: 2 },
      ],
      order,
    )
    expect(sorted.map((row) => row.allocation)).toEqual([1, 2, 3, 4])
  })
})

describe('sortPayloadByRelatedListOrder', () => {
  beforeEach(() => {
    clearRelatedListOrderCache()
    query.mockReset()
    loadReverseM2OChildren.mockReset()
    query.mockResolvedValue([
      {
        payload: {
          sections: [
            {
              groups: [
                {
                  fields: [
                    {
                      component: 'DataTable',
                      relatedCollection: 'work_order_item',
                      dataTable: {
                        sort: { field: 'allocation', order: 1 },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
    ])
    loadReverseM2OChildren.mockImplementation(async (collection: string) => {
      if (collection === 'worklist') {
        return [{ childEntityApiName: 'work_order_item', fkFieldApiName: 'worklist' }]
      }
      return []
    })
  })

  it('reorders generate payload worklist items by related-list allocation', async () => {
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
