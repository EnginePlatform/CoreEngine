import { describe, expect, it } from 'vitest'
import {
  filterHasEmptyInList,
  resolveRelatedTransferFilter,
} from './relatedTransferResolver'

describe('resolveRelatedTransferFilter M2M arrays', () => {
  it('rewrites _eq array tokens to _in', () => {
    expect(
      resolveRelatedTransferFilter(
        { equipment: { _eq: '$parent.profile.equipment' } },
        {
          parentRecord: {
            profile: {
              equipment: ['eq-1', 'eq-2'],
            },
          },
        },
      ),
    ).toEqual({
      equipment: { _in: ['eq-1', 'eq-2'] },
    })
  })

  it('keeps empty _in lists so callers can match nothing', () => {
    const filter = resolveRelatedTransferFilter(
      { equipment: { _eq: '$parent.profile.equipment' } },
      {
        parentRecord: {
          profile: {
            equipment: [],
          },
        },
      },
    )
    expect(filter).toEqual({ equipment: { _in: [] } })
    expect(filterHasEmptyInList(filter)).toBe(true)
  })
})
