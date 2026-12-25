import { describe, expect, it } from 'vitest'
import type { FieldDefinition } from '@/interfaces'
import {
  buildFieldTreeNodes,
  flattenFieldTreeOptions,
  MAX_NESTED_FIELD_TREE_DEPTH,
} from './fieldOptions'

function field(name: string, note?: string): FieldDefinition {
  return {
    field: name,
    type: 'string',
    meta: note ? { note } : null,
    schema: null,
  } as FieldDefinition
}

describe('buildFieldTreeNodes nested M2O', () => {
  it('expands second-hop M2O fields (account.price_group.*)', () => {
    const contactFields = [field('name', 'Name'), field('account', 'Account')]
    const accountFields = [
      field('name', 'Name'),
      field('price_group', 'Price group'),
    ]
    const priceGroupFields = [field('name', 'Name'), field('code', 'Code')]

    const nested = {
      account: accountFields,
      price_group: priceGroupFields,
    }

    const relatedOf: Record<string, Record<string, string>> = {
      contact: { account: 'account' },
      account: { price_group: 'price_group' },
      price_group: {},
    }

    const tree = buildFieldTreeNodes(
      contactFields,
      nested,
      (f, owning) => relatedOf[owning]?.[f.field] ?? '',
      {
        owningCollection: 'contact',
        maxDepth: MAX_NESTED_FIELD_TREE_DEPTH,
      },
    )

    const account = tree.find((node) => node.key === 'account')
    expect(account?.leaf).toBe(false)
    const priceGroup = account?.children?.find(
      (node) => node.key === 'account.price_group',
    )
    expect(priceGroup).toBeTruthy()
    expect(priceGroup?.leaf).toBe(false)
    const priceGroupName = priceGroup?.children?.find(
      (node) => node.key === 'account.price_group.name',
    )
    expect(priceGroupName?.leaf).toBe(true)
    expect(priceGroupName?.data.value).toBe('account.price_group.name')
    expect(priceGroupName?.data.label).toBe('Account / Price group / Name')
  })

  it('flattens nested paths for select options', () => {
    const deliveryFields = [field('item', 'Item')]
    const itemFields = [field('specimen_id', 'Specimen Id')]
    const tree = buildFieldTreeNodes(
      deliveryFields,
      { item: itemFields },
      (f) => (f.field === 'item' ? 'item' : ''),
      { owningCollection: 'delivery', maxDepth: 1 },
    )
    const options = flattenFieldTreeOptions(tree)
    expect(options.map((option) => option.value)).toEqual([
      'item',
      'item.specimen_id',
    ])
  })
})
