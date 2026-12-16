import { describe, expect, it } from 'vitest'
import type { RelationDefinition } from '@/interfaces'
import {
  bulkInsertAllowedSourceCollections,
  isBulkInsertSourceSkipField,
  listChildLookupBridgeCollections,
  nestedM2ORelatedCollections,
} from './relationHelpers'

function m2o(
  manyCollection: string,
  manyField: string,
  relatedCollection: string,
): RelationDefinition {
  return {
    collection: manyCollection,
    field: manyField,
    related_collection: relatedCollection,
    meta: {
      kind: 'M2O',
      many_collection: manyCollection,
      many_field: manyField,
      one_collection: relatedCollection,
    },
  }
}

const labRelations: RelationDefinition[] = [
  m2o('test_parameter', 'test_id', 'test'),
  m2o('test_parameter', 'user_created', 'users'),
  m2o('test_parameter', 'owner_id', 'users'),
  m2o('test_parameter', 'location_id', 'location'),
  m2o('test_parameter_reference', 'parameter', 'test_parameter'),
  m2o('test_parameter_reference', 'equipment_set', 'equipment_set'),
  m2o('test_parameter_reference', 'option', 'option'),
  m2o('equipment_test', 'test', 'test'),
  m2o('equipment_test', 'equipment_set', 'equipment_set'),
  m2o('test_option', 'test', 'test'),
  m2o('test_option', 'option', 'option'),
]

describe('nestedM2ORelatedCollections', () => {
  it('returns M2O targets on the source entity, skipping audit/location', () => {
    expect(nestedM2ORelatedCollections(labRelations, 'test_parameter')).toEqual(['test'])
  })
})

describe('isBulkInsertSourceSkipField', () => {
  it('skips audit, location, region, and parent fields', () => {
    expect(isBulkInsertSourceSkipField('user_created')).toBe(true)
    expect(isBulkInsertSourceSkipField('owner_id')).toBe(true)
    expect(isBulkInsertSourceSkipField('location_id')).toBe(true)
    expect(isBulkInsertSourceSkipField('region_id')).toBe(true)
    expect(isBulkInsertSourceSkipField('order_id', 'order_id')).toBe(true)
    expect(isBulkInsertSourceSkipField('item_id', 'order_id')).toBe(false)
  })
})

describe('bulkInsertAllowedSourceCollections', () => {
  it('includes business M2O targets and peers, not audit peers', () => {
    const relations: RelationDefinition[] = [
      m2o('order_item', 'item_id', 'item'),
      m2o('order_item', 'order_id', 'order'),
      m2o('order_item', 'owner_id', 'users'),
      m2o('order_item', 'user_created', 'users'),
      m2o('item_variant', 'item', 'item'),
      m2o('item_price', 'item', 'item'),
      m2o('incoming_message', 'owner_id', 'users'),
      m2o('equipment_test', 'owner_id', 'users'),
      m2o('equipment_test', 'item', 'item'),
    ]

    // Caller already filtered audit/parent out of m2oTargets.
    expect(
      bulkInsertAllowedSourceCollections(relations, 'order_item', ['item']).sort(),
    ).toEqual(['equipment_test', 'item', 'item_price', 'item_variant'])
  })

  it('returns empty when there are no business targets', () => {
    expect(bulkInsertAllowedSourceCollections(labRelations, 'order_item', [])).toEqual([])
  })
})

describe('listChildLookupBridgeCollections', () => {
  const candidates = [
    'equipment_test',
    'test_option',
    'equipment_set',
    'test',
    'test_parameter',
    'option',
  ]

  it('includes nested bridges via Parameter → Test for Equipment set picklist', () => {
    const hits = listChildLookupBridgeCollections(labRelations, candidates, {
      currentCollection: 'test_parameter_reference',
      sourceCollection: 'test_parameter',
      valueCollection: 'equipment_set',
    })
    expect(hits).toEqual([
      { collection: 'equipment_test', viaRelatedCollection: 'test' },
    ])
  })

  it('includes nested bridges via Parameter → Test for Option picklist', () => {
    const hits = listChildLookupBridgeCollections(labRelations, candidates, {
      currentCollection: 'test_parameter_reference',
      sourceCollection: 'test_parameter',
      valueCollection: 'option',
    })
    expect(hits).toEqual([
      { collection: 'test_option', viaRelatedCollection: 'test' },
    ])
  })

  it('still returns direct bridges to the source entity', () => {
    const relations: RelationDefinition[] = [
      m2o('item_variant', 'item', 'item'),
      m2o('item_variant', 'variant', 'variant'),
      m2o('order_item', 'item_id', 'item'),
      m2o('order_item', 'variant', 'variant'),
    ]
    const hits = listChildLookupBridgeCollections(
      relations,
      ['item_variant', 'variant', 'item'],
      {
        currentCollection: 'order_item',
        sourceCollection: 'item',
        valueCollection: 'variant',
      },
    )
    expect(hits).toEqual([
      { collection: 'item_variant', viaRelatedCollection: null },
    ])
  })
})
