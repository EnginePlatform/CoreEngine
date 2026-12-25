import { describe, expect, it } from 'vitest'
import {
  filterMentionsField,
  filterPinsRecordId,
  isInactiveActiveConstraint,
  rewriteInactiveActiveFilter,
  shouldApplyDefaultActiveFilter,
} from './activeListFilter.js'

describe('activeListFilter', () => {
  it('applies the default only when the object has is_active and the caller did not opt out', () => {
    expect(
      shouldApplyDefaultActiveFilter({ hasActive: true, filter: { name: { _eq: 'A' } } }),
    ).toBe(true)
    expect(shouldApplyDefaultActiveFilter({ hasActive: false })).toBe(false)
    expect(
      shouldApplyDefaultActiveFilter({ hasActive: true, includeInactive: true }),
    ).toBe(false)
    expect(
      shouldApplyDefaultActiveFilter({
        hasActive: true,
        filter: { is_active: { _eq: false } },
      }),
    ).toBe(false)
    expect(
      shouldApplyDefaultActiveFilter({
        hasActive: true,
        filter: { _and: [{ is_active: { _eq: true } }, { name: { _eq: 'A' } }] },
      }),
    ).toBe(false)
    expect(
      shouldApplyDefaultActiveFilter({
        hasActive: true,
        filter: { id: { _in: ['a', 'b'] } },
      }),
    ).toBe(false)
  })

  it('detects nested is_active mentions and id pins', () => {
    expect(filterMentionsField({ _or: [{ is_active: { _eq: true } }] }, 'is_active')).toBe(
      true,
    )
    expect(filterMentionsField({ account: { is_active: { _eq: true } } }, 'is_active')).toBe(
      false,
    )
    expect(filterPinsRecordId({ id: { _eq: 'rec-1' } })).toBe(true)
    expect(filterPinsRecordId({ _and: [{ id: { _in: ['rec-1'] } }] })).toBe(true)
    expect(filterPinsRecordId({ name: { _eq: 'A' } })).toBe(false)
  })

  it('treats false-ish is_active filters as inactive including null', () => {
    expect(isInactiveActiveConstraint(false)).toBe(true)
    expect(isInactiveActiveConstraint({ _eq: false })).toBe(true)
    expect(isInactiveActiveConstraint({ _neq: true })).toBe(true)
    expect(isInactiveActiveConstraint({ _eq: true })).toBe(false)
    expect(rewriteInactiveActiveFilter({ is_active: { _eq: false } })).toEqual({
      _and: [
        {
          _or: [{ is_active: { _eq: false } }, { is_active: { _is_null: true } }],
        },
      ],
    })
  })
})
