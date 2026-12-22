import { describe, expect, it } from 'vitest'
import {
  canChangeRecordOwner,
  canWriteOwnedRecord,
} from './ownerRowWriteAccess'

const owned = { owner_id: 'user-a', user_created: 'user-a' }
const other = { owner_id: 'user-b', user_created: 'user-b' }

describe('canWriteOwnedRecord', () => {
  it('allows writes on records the user does not own when Owner row security is off', () => {
    expect(
      canWriteOwnedRecord(other, 'user-a', { ownerRowSecurity: false }),
    ).toBe(true)
  })

  it('denies writes on records the user does not own when Owner row security is on', () => {
    expect(
      canWriteOwnedRecord(other, 'user-a', { ownerRowSecurity: true }),
    ).toBe(false)
  })

  it('allows writes on owned records when Owner row security is on', () => {
    expect(
      canWriteOwnedRecord(owned, 'user-a', { ownerRowSecurity: true }),
    ).toBe(true)
  })

  it('falls back to Created By when Owner is empty', () => {
    expect(
      canWriteOwnedRecord(
        { owner_id: null, user_created: 'user-a' },
        'user-a',
        { ownerRowSecurity: true },
      ),
    ).toBe(true)
  })

  it('lets Modify all bypass the owner match', () => {
    expect(
      canWriteOwnedRecord(other, 'user-a', {
        ownerRowSecurity: true,
        bypassOwnerFilter: true,
      }),
    ).toBe(true)
  })
})

describe('canChangeRecordOwner', () => {
  it('still requires ownership when Owner row security is on', () => {
    expect(
      canChangeRecordOwner(other, 'user-a', {
        ownerRowSecurity: true,
        canUpdate: true,
      }),
    ).toBe(false)
  })
})
