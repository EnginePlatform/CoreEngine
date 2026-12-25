import { describe, expect, it } from 'vitest'
import { splitAutomationSetFieldPath } from './automationSetFieldOptions'

describe('splitAutomationSetFieldPath', () => {
  it('splits related set-field paths', () => {
    expect(splitAutomationSetFieldPath('item.test_status_id')).toEqual({
      root: 'item',
      leaf: 'test_status_id',
    })
    expect(splitAutomationSetFieldPath('is_delivered')).toBeNull()
  })
})
