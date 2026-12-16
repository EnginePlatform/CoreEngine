import { describe, expect, it } from 'vitest'
import type { RelationDefinition } from '@/interfaces'
import {
  m2mJunctionCollectionName,
  m2mJunctionFieldName,
  m2mParentFkFieldName,
} from './m2mSchema'

const relations: RelationDefinition[] = [
  {
    collection: 'profile',
    field: 'equipment',
    related_collection: 'equipment',
    meta: {
      kind: 'M2M',
      one_collection: 'profile',
      one_field: 'equipment',
      many_collection: 'profile_equipment',
      many_field: 'profile_id',
      junction_field: 'equipment_id',
    },
  },
]

describe('m2m junction meta helpers', () => {
  it('reads junction collection / FKs for Profile.equipment', () => {
    expect(m2mJunctionCollectionName('profile', 'equipment', relations)).toBe(
      'profile_equipment',
    )
    expect(m2mParentFkFieldName('profile', 'equipment', relations)).toBe('profile_id')
    expect(m2mJunctionFieldName('profile', 'equipment', relations)).toBe('equipment_id')
  })
})
