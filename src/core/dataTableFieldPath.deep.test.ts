import { describe, expect, it } from 'vitest'
import type { FieldDefinition, RelationDefinition } from '@/interfaces'
import {
  buildPathRequestFields,
  collectNestedPathRelatedCollections,
  resolveColumnFieldPath,
} from './dataTableFieldPath'

function field(
  collection: string,
  name: string,
  type = 'string',
): FieldDefinition {
  return {
    collection,
    field: name,
    type,
    meta: null,
    schema: null,
  } as FieldDefinition
}

const relations: RelationDefinition[] = [
  {
    collection: 'contact',
    field: 'account',
    related_collection: 'account',
    meta: { kind: 'M2O' },
  },
  {
    collection: 'account',
    field: 'price_group',
    related_collection: 'price_group',
    meta: { kind: 'M2O' },
  },
] as RelationDefinition[]

const contactFields = [field('contact', 'account', 'uuid')]
const accountFields = [
  field('account', 'name'),
  field('account', 'price_group', 'uuid'),
]
const priceGroupFields = [
  field('price_group', 'name'),
  field('price_group', 'code'),
]

const related = {
  account: accountFields,
  price_group: priceGroupFields,
}

describe('resolveColumnFieldPath deep M2O', () => {
  it('resolves account.price_group as nested M2O column', () => {
    const resolved = resolveColumnFieldPath(
      'contact',
      'account.price_group',
      contactFields,
      relations,
      related,
    )
    expect(resolved?.path).toBe('account.price_group')
    expect(resolved?.valueCollection).toBe('account')
    expect(resolved?.nestedField).toBe('price_group')
    expect(resolved?.relatedCollection).toBe('price_group')
    expect(resolved?.requestFields).toEqual(
      expect.arrayContaining([
        'account',
        'account.id',
        'account.price_group',
        'account.price_group.id',
      ]),
    )
  })

  it('resolves account.price_group.name as second-hop scalar', () => {
    const resolved = resolveColumnFieldPath(
      'contact',
      'account.price_group.name',
      contactFields,
      relations,
      related,
    )
    expect(resolved?.path).toBe('account.price_group.name')
    expect(resolved?.valueCollection).toBe('price_group')
    expect(resolved?.nestedField).toBe('name')
    expect(resolved?.relatedCollection).toBeUndefined()
    expect(resolved?.requestFields).toEqual(
      expect.arrayContaining([
        'account',
        'account.price_group',
        'account.price_group.name',
      ]),
    )
  })
})

describe('collectNestedPathRelatedCollections deep', () => {
  it('includes second-hop related collections', () => {
    const cols = collectNestedPathRelatedCollections(
      ['account.price_group.name'],
      contactFields,
      relations,
      related,
    )
    expect(cols.has('account')).toBe(true)
    expect(cols.has('price_group')).toBe(true)
  })
})

describe('buildPathRequestFields', () => {
  it('requests each hop prefix and intermediate ids', () => {
    expect(buildPathRequestFields(['account', 'price_group', 'name'])).toEqual(
      expect.arrayContaining([
        'account',
        'account.id',
        'account.price_group',
        'account.price_group.id',
        'account.price_group.name',
      ]),
    )
    expect(
      buildPathRequestFields(['account', 'price_group', 'name']),
    ).not.toContain('account.price_group.name.id')
  })
})
