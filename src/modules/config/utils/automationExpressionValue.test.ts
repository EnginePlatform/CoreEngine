import { describe, expect, it } from 'vitest'
import { isAutomationExpressionValue } from './automationExpressionValue'

describe('isAutomationExpressionValue', () => {
  it('detects related-path templates used to stamp lookup fields', () => {
    expect(isAutomationExpressionValue('{{worklist_item.worklist_id}}')).toBe(true)
  })

  it('detects NOW / NULL / current-user tokens', () => {
    expect(isAutomationExpressionValue('$NOW')).toBe(true)
    expect(isAutomationExpressionValue('$NULL')).toBe(true)
    expect(isAutomationExpressionValue('$CURRENT_USER')).toBe(true)
    expect(isAutomationExpressionValue('$CURRENT_USER.profile')).toBe(true)
  })

  it('treats record ids and empty values as literals', () => {
    expect(isAutomationExpressionValue('')).toBe(false)
    expect(isAutomationExpressionValue('ce16d5f0-834e-487e-952c-8a6a22ab24fc')).toBe(
      false,
    )
  })
})
