import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/core/currentUser', () => ({
  currentUserId: vi.fn(async () => 'sales-user-1'),
}))

vi.mock('@/modules/entities/services/collectionSchema', () => ({
  getCachedCollectionFields: vi.fn(async () => [
    { field: 'id', schema: { is_primary_key: true } },
    { field: 'profile' },
  ]),
  getCachedRelations: vi.fn(async () => [
    {
      collection: 'worklist',
      field: 'user_created',
      related_collection: 'users',
      meta: {
        kind: 'M2O',
        many_collection: 'worklist',
        many_field: 'user_created',
        one_collection: 'users',
      },
    },
  ]),
}))

vi.mock('@/modules/entities/services/relatedTransfer', () => ({
  readRelatedTransferItems: vi.fn(async () => [
    {
      id: 'sales-user-1',
      profile: {
        id: 'profile-1',
        equipment: ['eq-cobas'],
      },
    },
  ]),
}))

vi.mock('@/modules/entities/services/relatedTransferData', () => ({
  enrichedParentRecordForLookup: vi.fn(async (_filter, ctx) => ctx.parentRecord),
}))

import { currentUserId } from '@/core/currentUser'
import { resolveChildLookupFilterContext } from './childLookupParentContext'

describe('resolveChildLookupFilterContext $CURRENT_USER parent', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('loads the session user when Parent collection is $CURRENT_USER', async () => {
    const context = await resolveChildLookupFilterContext({
      filter: { equipment: { _eq: '$parent.profile.equipment' } },
      entityCollection: 'worklist',
      sourceRecord: {},
      entityParentField: '$CURRENT_USER',
    })

    expect(currentUserId).toHaveBeenCalled()
    expect(context.parentId).toBe('sales-user-1')
    expect(context.parentRecord).toMatchObject({
      id: 'sales-user-1',
      profile: {
        equipment: ['eq-cobas'],
      },
    })
  })
})
