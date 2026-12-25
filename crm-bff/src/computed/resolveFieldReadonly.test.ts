import { describe, expect, it } from 'vitest'
import { resolveFieldReadonly } from './fieldMeta.js'

describe('resolveFieldReadonly', () => {
  it('keeps stored readonly for non-name fields', () => {
    expect(
      resolveFieldReadonly('description', true, {}, 'input', true),
    ).toBe(true)
    expect(
      resolveFieldReadonly('name', false, { computeMode: 'none' }, 'input', true),
    ).toBe(true)
  })

  it('locks system Name when Auto Number', () => {
    expect(
      resolveFieldReadonly(
        'name',
        true,
        { computeMode: 'autoNumber', autoNumber: { displayFormat: '{0000}' } },
        'input',
        false,
      ),
    ).toBe(true)
  })

  it('respects stored readonly for String system Name', () => {
    expect(
      resolveFieldReadonly('name', true, { computeMode: 'none' }, 'input', true),
    ).toBe(true)
    expect(
      resolveFieldReadonly('name', true, { computeMode: 'none' }, 'input', false),
    ).toBe(false)
  })

  it('keeps location_id editable even when stored readonly is true', () => {
    expect(
      resolveFieldReadonly('location_id', true, {}, 'select-dropdown-m2o', true),
    ).toBe(false)
    expect(
      resolveFieldReadonly(
        'location_id',
        false,
        {},
        'select-dropdown-m2o',
        true,
      ),
    ).toBe(false)
  })
})
