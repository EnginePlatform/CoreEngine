import { describe, expect, it } from 'vitest'
import type { FieldDefinition, RelationDefinition } from '@/interfaces'
import { flattenParentM2MFilterValues } from './relatedTransferLookups'

function field(name: string, iface?: string): FieldDefinition {
  return {
    field: name,
    type: iface?.includes('list-m2m') ? 'alias' : 'uuid',
    meta: iface ? { interface: iface, note: name } : { note: name },
    schema: null,
  } as FieldDefinition
}

const relations: RelationDefinition[] = [
  {
    collection: 'users',
    field: 'profile',
    related_collection: 'profile',
    meta: {
      kind: 'M2O',
      many_collection: 'users',
      many_field: 'profile',
      one_collection: 'profile',
    },
  },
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

describe('flattenParentM2MFilterValues', () => {
  it('replaces Profile M2M junction rows with related equipment ids', () => {
    const parentRecord: Record<string, unknown> = {
      profile: {
        id: 'profile-1',
        equipment: [
          { id: 'link-1', equipment_id: 'eq-1' },
          { id: 'link-2', equipment_id: { id: 'eq-2' } },
        ],
      },
    }
    const fields: Record<string, FieldDefinition[]> = {
      users: [field('profile')],
      profile: [field('equipment', 'list-m2m')],
    }

    flattenParentM2MFilterValues(
      parentRecord,
      'users',
      { equipment: { _eq: '$parent.profile.equipment' } },
      relations,
      (collection) => fields[collection] ?? [],
    )

    expect(parentRecord.profile).toMatchObject({
      id: 'profile-1',
      equipment: ['eq-1', 'eq-2'],
    })
  })
})
