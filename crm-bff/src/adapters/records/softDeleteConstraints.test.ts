import { beforeEach, describe, expect, it, vi } from 'vitest'

const { query, resolveRecordsStore, storeUpdate, storeFindMany } = vi.hoisted(
  () => ({
    query: vi.fn(),
    resolveRecordsStore: vi.fn(),
    storeUpdate: vi.fn(),
    storeFindMany: vi.fn(),
  }),
)

vi.mock('../../db/pool.js', () => ({ query }))
vi.mock('./registry.js', () => ({ resolveRecordsStore }))

import { enforceSoftDeleteConstraints } from './softDeleteConstraints.js'

describe('enforceSoftDeleteConstraints SET NULL', () => {
  beforeEach(() => {
    query.mockReset()
    resolveRecordsStore.mockReset()
    storeUpdate.mockReset()
    storeFindMany.mockReset()
    resolveRecordsStore.mockResolvedValue({
      update: storeUpdate,
      findMany: storeFindMany,
    })
  })

  it('clears child FKs through the update callback, not a raw store write', async () => {
    query.mockResolvedValue([
      {
        child_entity: 'work_order_item',
        child_label: 'Work order item',
        field_api_name: 'worklist',
        field_label: 'Worklist',
        on_delete: 'SET NULL',
      },
    ])
    storeFindMany.mockResolvedValue({
      nodes: [{ id: 'item-0048' }],
      totalCount: 1,
    })

    const softDeleteChild = vi.fn()
    const clearChildFk = vi.fn(async () => undefined)

    await enforceSoftDeleteConstraints(
      'worklist',
      'wl-0014',
      softDeleteChild,
      clearChildFk,
    )

    expect(clearChildFk).toHaveBeenCalledTimes(1)
    expect(clearChildFk).toHaveBeenCalledWith(
      'work_order_item',
      'item-0048',
      'worklist',
    )
    expect(storeUpdate).not.toHaveBeenCalled()
    expect(softDeleteChild).not.toHaveBeenCalled()
  })
})
