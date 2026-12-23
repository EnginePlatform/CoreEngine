import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FieldDefinition, RelationDefinition } from '@/interfaces'
import type { ParentRelatedCollectionRef } from '@/modules/entities/services/collectionSchema'

const relations: RelationDefinition[] = [
  {
    collection: 'work_order_item',
    field: 'work_order_id',
    related_collection: 'work_order',
    meta: {
      kind: 'M2O',
      many_collection: 'work_order_item',
      many_field: 'work_order_id',
      one_collection: 'work_order',
    },
  },
  {
    collection: 'work_order_item_param',
    field: 'item',
    related_collection: 'work_order_item',
    meta: {
      kind: 'M2O',
      many_collection: 'work_order_item_param',
      many_field: 'item',
      one_collection: 'work_order_item',
    },
  },
  {
    collection: 'work_order_item_param_note',
    field: 'param_id',
    related_collection: 'work_order_item_param',
    meta: {
      kind: 'M2O',
      many_collection: 'work_order_item_param_note',
      many_field: 'param_id',
      one_collection: 'work_order_item_param',
    },
  },
]

const fieldsByCollection: Record<string, FieldDefinition[]> = {
  work_order: [
    { collection: 'work_order', field: 'id', type: 'uuid' },
    { collection: 'work_order', field: 'name', type: 'string' },
  ],
  work_order_item: [
    { collection: 'work_order_item', field: 'id', type: 'uuid' },
    { collection: 'work_order_item', field: 'name', type: 'string' },
    { collection: 'work_order_item', field: 'work_order_id', type: 'uuid' },
  ],
  work_order_item_param: [
    { collection: 'work_order_item_param', field: 'id', type: 'uuid' },
    { collection: 'work_order_item_param', field: 'result', type: 'string' },
    { collection: 'work_order_item_param', field: 'item', type: 'uuid' },
  ],
  work_order_item_param_note: [
    { collection: 'work_order_item_param_note', field: 'id', type: 'uuid' },
    { collection: 'work_order_item_param_note', field: 'note', type: 'string' },
  ],
}

function relatedRef(
  relatedCollection: string,
  field: string,
  parent: string,
): ParentRelatedCollectionRef {
  const relation = relations.find(
    (entry) =>
      entry.collection === relatedCollection &&
      entry.field === field &&
      entry.related_collection === parent,
  )!
  return {
    id: `related-${relatedCollection}-${field}`,
    relatedCollection,
    relationKey: `${relatedCollection}_${field}`,
    relation,
    isFilesJunction: false,
  }
}

vi.mock('@/modules/entities/services/collectionSchema', () => ({
  getCachedRelations: vi.fn(async () => relations),
  getCachedCollectionFields: vi.fn(async (collection: string) => fieldsByCollection[collection] ?? []),
  listParentRelatedCollections: vi.fn(async (collection: string) => {
    if (collection === 'work_order') {
      return [relatedRef('work_order_item', 'work_order_id', 'work_order')]
    }
    if (collection === 'work_order_item') {
      return [relatedRef('work_order_item_param', 'item', 'work_order_item')]
    }
    if (collection === 'work_order_item_param') {
      return [relatedRef('work_order_item_param_note', 'param_id', 'work_order_item_param')]
    }
    return []
  }),
}))

vi.mock('@/core/itemGroupPriceTree', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/core/itemGroupPriceTree')>()
  return {
    ...actual,
    resolveItemGroupPriceTreeOptionsFromContext: vi.fn(async () => ({})),
  }
})

describe('buildDocSourceSamplePayload nested child collections', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('includes grandchild collections such as work order item params', async () => {
    const { buildDocSourceSamplePayload } = await import('./docSourceSamplePayload')
    const payload = await buildDocSourceSamplePayload('work_order')

    const items = payload.work_order_item_work_order_id
    expect(Array.isArray(items)).toBe(true)
    const item = (items as Record<string, unknown>[])[0]
    expect(item).toBeTruthy()

    const params = item.work_order_item_param_item
    expect(Array.isArray(params)).toBe(true)
    const param = (params as Record<string, unknown>[])[0]
    expect(param?.result).toBe('sample_result')
    expect(param?.work_order_item_param_note_param_id).toBeUndefined()
  })
})
