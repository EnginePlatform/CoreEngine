import { describe, expect, it } from 'vitest'
import {
  relatedListScopeKey,
  sameRelatedListScope,
} from '@/core/relatedListCascade'

describe('relatedListCascade scope', () => {
  it('matches shared sibling scopes for cascade', () => {
    const equipmentSet = {
      collection: 'equipment_test',
      parentField: 'test_id',
      relatedField: 'test',
      linkKind: 'shared' as const,
    }
    const testField = {
      collection: 'equipment_test',
      parentField: 'test_id',
      relatedField: 'test',
      linkKind: 'shared' as const,
    }
    expect(sameRelatedListScope(equipmentSet, testField)).toBe(true)
    expect(relatedListScopeKey(equipmentSet)).toBe(
      'shared|equipment_test|test_id|test',
    )
  })

  it('does not match different related lists', () => {
    expect(
      sameRelatedListScope(
        {
          collection: 'equipment_test',
          parentField: 'test_id',
          relatedField: 'test',
          linkKind: 'shared',
        },
        {
          collection: 'delivery_item',
          parentField: 'item',
          linkKind: 'reverse',
        },
      ),
    ).toBe(false)
  })
})
