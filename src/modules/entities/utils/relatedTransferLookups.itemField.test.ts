import { describe, expect, it } from 'vitest'
import type { RelatedTransferSettings } from '@/interfaces'
import {
  buildCreatePayload,
  buildPendingPayload,
  resolveItemFieldLinkValue,
} from './relatedTransferLookups'

function settings(partial: {
  itemField?: string
  copyFromSource?: Record<string, string>
  sourceCollection?: string
}): RelatedTransferSettings {
  return {
    source: {
      mode: 'tree',
      itemCollection: partial.sourceCollection ?? 'item_price',
      itemPrimaryKey: 'id',
    },
    target: {
      collection: 'order_item',
      parentField: 'order_id',
      itemField: partial.itemField ?? 'item_id',
      columns: [{ field: 'item_id', header: 'Item', enabled: true }],
    },
    mapping: {
      copyFromSource: partial.copyFromSource ?? { item_id: 'id' },
      defaults: {},
      values: {},
      lookups: {},
    },
  }
}

describe('resolveItemFieldLinkValue', () => {
  const sourceRecord = {
    id: 'price-row-1',
    item: 'item-uuid-1',
    price: 56.66,
  }

  it('uses source PK when itemField related collection matches source (lineage)', () => {
    expect(
      resolveItemFieldLinkValue(sourceRecord, 'opportunity_item', {
        parentRecord: {},
        parentId: undefined,
        parentField: 'quote',
        sourcePrimaryKey: 'id',
        sourceCollection: 'opportunity_item',
        itemFieldRelatedCollection: 'opportunity_item',
        sourceRelationCollections: new Map(),
      }),
    ).toBe('price-row-1')
  })

  it('copies nested catalog M2O when source is a peer bridge (item_price → item)', () => {
    expect(
      resolveItemFieldLinkValue(
        sourceRecord,
        'item_id',
        {
          parentRecord: {},
          parentId: undefined,
          parentField: 'order_id',
          sourcePrimaryKey: 'id',
          sourceCollection: 'item_price',
          itemFieldRelatedCollection: 'item',
          sourceRelationCollections: new Map([['item', 'item']]),
        },
        { item_id: 'id' },
      ),
    ).toBe('item-uuid-1')
  })

  it('honors copyFromSource when it names a real source M2O field', () => {
    expect(
      resolveItemFieldLinkValue(
        sourceRecord,
        'item_id',
        {
          parentRecord: {},
          parentId: undefined,
          parentField: 'order_id',
          sourcePrimaryKey: 'id',
          sourceCollection: 'item_price',
          itemFieldRelatedCollection: 'item',
          sourceRelationCollections: new Map([
            ['item', 'item'],
            ['price_group', 'item_price_group'],
          ]),
        },
        { item_id: 'item' },
      ),
    ).toBe('item-uuid-1')
  })

  it('falls back to source.item when relation map is cold', () => {
    expect(
      resolveItemFieldLinkValue(
        sourceRecord,
        'item_id',
        {
          parentRecord: {},
          parentId: undefined,
          parentField: 'order_id',
          sourcePrimaryKey: 'id',
          sourceCollection: 'item_price',
          itemFieldRelatedCollection: 'item',
          sourceRelationCollections: new Map(),
        },
        { item_id: 'id' },
      ),
    ).toBe('item-uuid-1')
  })
})

describe('buildCreatePayload / buildPendingPayload itemField', () => {
  const context = {
    parentRecord: { id: 'order-1' },
    parentId: 'order-1',
    parentField: 'order_id',
    sourcePrimaryKey: 'id',
    sourceCollection: 'item_price',
    itemFieldRelatedCollection: 'item',
    sourceRelationCollections: new Map([['item', 'item']]),
  }

  const sourceRecord = {
    id: 'price-row-1',
    item: { id: 'item-uuid-1', name: 'AST (GOT)' },
    price: 56.66,
  }

  it('writes catalog item id (not item_price id) into item_id', () => {
    const payload = buildCreatePayload(settings({}), sourceRecord, context)
    expect(payload.item_id).toBe('item-uuid-1')
    expect(payload.order_id).toBe('order-1')
  })

  it('re-pins item_id on submit even when draft still has the price-row id', () => {
    const payload = buildPendingPayload(
      settings({}),
      {
        key: 'pending:price-row-1',
        kind: 'pending',
        source: sourceRecord,
        draft: {
          item_id: 'price-row-1',
          quantity: 0,
          state: { __crmValueType: 'm2o', id: 'pending-state', label: 'Pending' },
        },
        lookupOptions: {},
      },
      context,
    )
    expect(payload.item_id).toBe('item-uuid-1')
    expect(payload.state).toBe('pending-state')
    expect(payload.quantity).toBe(0)
  })
})
