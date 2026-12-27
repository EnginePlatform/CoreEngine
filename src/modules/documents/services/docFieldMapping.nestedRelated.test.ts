import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RelationDefinition } from '@/interfaces'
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
]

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

const bridgeReadItem = vi.fn()
const bridgeReadItems = vi.fn()

vi.mock('@docengine/editor', () => ({
  applyFieldMapping: vi.fn(),
  buildMappingResultFromRules: vi.fn(),
  buildTemplateExport: vi.fn(),
  getTableMappingSourcePath: vi.fn(() => ''),
  isFieldMappingSpec: vi.fn(() => false),
  isTableMappingObject: vi.fn(() => false),
  normalizeFieldMappingSpec: vi.fn((value: unknown) => value),
  parseMappingResultToRules: vi.fn(() => []),
  toAbsoluteColumnPath: vi.fn((source: string, relative: string) => `${source}.${relative}`),
}))

vi.mock('@/core/graphql/itemsBridge', () => ({
  bridgeReadItem: (...args: unknown[]) => bridgeReadItem(...args),
  bridgeReadItems: (...args: unknown[]) => bridgeReadItems(...args),
}))

vi.mock('@/modules/entities/services/collectionSchema', () => ({
  getCachedRelations: vi.fn(async () => relations),
  getCachedCollectionFields: vi.fn(async () => [
    { collection: 'work_order', field: 'id', type: 'uuid' },
    { collection: 'work_order', field: 'name', type: 'string' },
  ]),
  fetchCollectionDisplayTemplate: vi.fn(async () => '{{name}}'),
  fetchRelatedCollectionOptionById: vi.fn(async () => null),
  listParentRelatedCollections: vi.fn(async (collection: string) => {
    if (collection === 'work_order') {
      return [relatedRef('work_order_item', 'work_order_id', 'work_order')]
    }
    if (collection === 'work_order_item') {
      return [relatedRef('work_order_item_param', 'item', 'work_order_item')]
    }
    return []
  }),
}))

vi.mock('@/modules/config/utils/recordPageRelatedList', () => ({
  resolveRelatedListDataTableField: vi.fn(async () => null),
}))

vi.mock('@/core/itemGroupPriceTree', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/core/itemGroupPriceTree')>()
  return {
    ...actual,
    resolveItemGroupPriceTreeOptionsFromContext: vi.fn(async () => ({})),
    mappingNeedsItemGroupPriceTree: vi.fn(() => false),
  }
})

describe('fetchDocMappingPayload nested child collections', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    bridgeReadItem.mockResolvedValue({ id: 'wo-1', name: 'WO-1' })
    bridgeReadItems.mockImplementation(async (collection: string) => {
      if (collection === 'work_order_item') {
        return [{ id: 'item-1', work_order_id: 'wo-1', name: 'CBC' }]
      }
      if (collection === 'work_order_item_param') {
        return [{ id: 'param-1', item: 'item-1', result: '5.2' }]
      }
      return []
    })
  })

  it('nests work order item params under each work order item', async () => {
    const { fetchDocMappingPayload } = await import('./docFieldMapping')
    const payload = await fetchDocMappingPayload(
      'work_order',
      'wo-1',
      {
        Result: '$payload.work_order_item_work_order_id.work_order_item_param_item.result',
      },
    )

    const items = payload.work_order_item_work_order_id as Array<Record<string, unknown>>
    expect(items).toHaveLength(1)
    const params = items[0]?.work_order_item_param_item as Array<Record<string, unknown>>
    expect(params).toEqual([
      expect.objectContaining({ id: 'param-1', result: '5.2' }),
    ])
  })
})
