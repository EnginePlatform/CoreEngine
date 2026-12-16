import { describe, expect, it } from 'vitest'
import type { FieldDefinition } from '@/interfaces'
import { nestedFieldOptions } from './fieldOptions'

function field(name: string, note: string, iface?: string): FieldDefinition {
  return {
    field: name,
    type: iface?.includes('list-m2m') ? 'alias' : 'uuid',
    meta: {
      note,
      ...(iface ? { interface: iface } : {}),
    },
    schema: null,
  } as FieldDefinition
}

describe('nestedFieldOptions M2M', () => {
  it('includes nested list-m2m fields such as Profile / Equipment', () => {
    const userFields = [field('profile', 'Profile'), field('name', 'Name')]
    const profileFields = [
      field('name', 'Name'),
      field('equipment', 'Equipment', 'list-m2m'),
    ]

    const options = nestedFieldOptions(
      userFields,
      { profile: profileFields },
      (item) => (item.field === 'profile' ? 'profile' : ''),
    )

    expect(options).toEqual(
      expect.arrayContaining([
        { label: 'Profile', value: 'profile' },
        { label: 'Profile / Name', value: 'profile.name' },
        { label: 'Profile / Equipment', value: 'profile.equipment' },
      ]),
    )
  })
})
