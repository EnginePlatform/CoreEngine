import { describe, expect, it } from 'vitest'
import {
  resolveRelatedTransferFilter,
  resolveRelatedTransferValue,
} from './relatedTransferResolver'
import { filterPairsFromFilter, filterFromPairs } from './relatedTransferFilterPairs'

describe('$CURRENT_USER filter tokens', () => {
  it('resolves bare $CURRENT_USER to session id', () => {
    expect(
      resolveRelatedTransferValue('$CURRENT_USER', { currentUserId: 'user-1' }),
    ).toBe('user-1')
  })

  it('resolves nested $CURRENT_USER.profile.equipment and rewrites to _in', () => {
    expect(
      resolveRelatedTransferFilter(
        { equipment: { _eq: '$CURRENT_USER.profile.equipment' } },
        {
          currentUserId: 'user-1',
          currentUserRecord: {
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

  it('round-trips currentUser filter pairs', () => {
    const filter = {
      equipment: { _eq: '$CURRENT_USER.profile.equipment' },
    }
    const pairs = filterPairsFromFilter(filter)
    expect(pairs).toEqual([
      {
        sourceField: 'equipment',
        filterField: 'profile.equipment',
        operator: '_eq',
        valueKind: 'currentUser',
      },
    ])
    expect(filterFromPairs(pairs)).toEqual(filter)
  })
})
