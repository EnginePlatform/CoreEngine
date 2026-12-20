import { describe, expect, it } from 'vitest'
import { splitRelationFields } from './relations.js'

describe('splitRelationFields', () => {
  it('expands *.* across every known relation field', () => {
    const { direct, relations } = splitRelationFields(
      ['*', '*.*'],
      new Set(['profile', 'role_id']),
    )
    expect(direct).toContain('*')
    expect(relations.get('profile')).toEqual(['*'])
    expect(relations.get('role_id')).toEqual(['*'])
  })

  it('keeps explicit nested paths', () => {
    const { relations } = splitRelationFields(
      ['profile.equipment', 'profile.equipment.equipment_id'],
      new Set(['profile']),
    )
    expect(relations.get('profile')).toEqual([
      'equipment',
      'equipment.equipment_id',
    ])
  })
})
