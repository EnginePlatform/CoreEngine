import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/core/currentUser', () => ({
  currentUserId: vi.fn(async () => 'sales-user-1'),
}))

vi.mock('@/core/profilePreview', () => ({
  applyProfilePreviewToUserRecord: vi.fn((record: Record<string, unknown>) => record),
  getProfilePreviewOverride: vi.fn(() => undefined),
}))

vi.mock('@/modules/entities/services/collectionSchema', () => ({
  getCachedCollectionFields: vi.fn(async (collection?: string) => {
    if (collection === 'profile') {
      return [
        { field: 'id', schema: { is_primary_key: true } },
        { field: 'equipment', meta: { interface: 'list-m2m' } },
      ]
    }
    return [
      { field: 'id', schema: { is_primary_key: true } },
      { field: 'profile' },
    ]
  }),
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
    {
      collection: 'profile',
      field: 'equipment',
      related_collection: 'equipment',
      meta: {
        kind: 'M2M',
        one_collection: 'profile',
        one_field: 'equipment',
        many_collection: 'profile_equipment',
        many_field: 'profile_id',
        junction_field: 'equipment_id',
      },
    },
  ]),
}))

const readRelatedTransferItems = vi.fn(
  async (
    _collection?: string,
    _params?: Record<string, unknown>,
    _options?: { skipRolePreview?: boolean },
  ): Promise<Array<Record<string, unknown>>> => [
    {
      id: 'sales-user-1',
      profile: {
        id: 'profile-1',
        equipment: ['eq-cobas'],
      },
    },
  ],
)

vi.mock('@/modules/entities/services/relatedTransfer', () => ({
  readRelatedTransferItems: (
    collection: string,
    params: Record<string, unknown>,
    options?: { skipRolePreview?: boolean },
  ) => readRelatedTransferItems(collection, params, options),
}))

vi.mock('@/modules/entities/services/relatedTransferData', () => ({
  enrichedParentRecordForLookup: vi.fn(async (_filter, ctx) => ctx.parentRecord),
}))

import { currentUserId } from '@/core/currentUser'
import {
  nestedParentLookupFields,
  resolveChildLookupFilterContext,
} from './childLookupParentContext'

describe('nestedParentLookupFields', () => {
  it('requests explicit relation paths instead of bare *.*', () => {
    const fields = nestedParentLookupFields(['profile.equipment'], ['id'])
    expect(fields).toEqual(
      expect.arrayContaining([
        'id',
        '*',
        'profile',
        'profile.*',
        'profile.equipment',
        'profile.equipment.*',
      ]),
    )
    expect(fields).not.toContain('*.*')
  })
})

describe('resolveChildLookupFilterContext $CURRENT_USER parent', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    readRelatedTransferItems.mockImplementation(async () => [
      {
        id: 'sales-user-1',
        profile: {
          id: 'profile-1',
          equipment: ['eq-cobas'],
        },
      },
    ])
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

    expect(readRelatedTransferItems).toHaveBeenCalledWith(
      'users',
      expect.objectContaining({
        fields: expect.arrayContaining([
          'profile',
          'profile.equipment',
          'profile.equipment.*',
        ]),
      }),
      { skipRolePreview: true },
    )
    const requested = readRelatedTransferItems.mock.calls[0]?.[1] as
      | { fields?: string[] }
      | undefined
    expect(requested?.fields ?? []).not.toContain('*.*')
  })

  it('reloads Profile equipment when expand returned an empty M2M array', async () => {
    const { getProfilePreviewOverride } = await import('@/core/profilePreview')
    vi.mocked(getProfilePreviewOverride).mockReturnValue('profile-nurse')

    readRelatedTransferItems.mockImplementation(async (collection?: string) => {
      if (collection === 'users') {
        return [
          {
            id: 'sales-user-1',
            profile: { id: 'profile-nurse', equipment: [] },
          },
        ]
      }
      if (collection === 'profile') {
        return [{ id: 'profile-nurse', equipment: [] }]
      }
      if (collection === 'profile_equipment') {
        return [
          {
            id: 'pe-1',
            profile_id: 'profile-nurse',
            equipment_id: 'eq-express',
          },
        ]
      }
      return []
    })

    // enrichedParentRecordForLookup is mocked to pass through — hydrate must
    // still query the junction when equipment is [].
    const context = await resolveChildLookupFilterContext({
      filter: { equipment_id: { _eq: '$parent.profile.equipment' } },
      entityCollection: 'worklist',
      sourceRecord: {},
      entityParentField: '$CURRENT_USER',
    })

    expect(context.parentRecord.profile).toMatchObject({
      equipment: ['eq-express'],
    })
    expect(readRelatedTransferItems).toHaveBeenCalledWith(
      'profile_equipment',
      expect.objectContaining({
        filter: { profile_id: { _eq: 'profile-nurse' } },
      }),
      { skipRolePreview: true },
    )
  })

  it('ensureProfileEquipmentIds fills equipment from junction by Profile override', async () => {
    const { getProfilePreviewOverride } = await import('@/core/profilePreview')
    const { ensureProfileEquipmentIds } = await import('./childLookupParentContext')
    vi.mocked(getProfilePreviewOverride).mockReturnValue(
      '600447af-4385-4634-874f-affa8d2a47fe',
    )
    readRelatedTransferItems.mockImplementation(async (collection?: string) => {
      if (collection === 'profile_equipment') {
        return [{ id: 'pe-1', equipment_id: 'fe0bfdd4-a572-49aa-8821-d6995ad8d28d' }]
      }
      return []
    })

    const next = await ensureProfileEquipmentIds(
      { id: 'user-1', profile: 'other-profile' },
      { equipment_id: { _eq: '$parent.profile.equipment' } },
    )
    expect(next.profile).toMatchObject({
      id: '600447af-4385-4634-874f-affa8d2a47fe',
      equipment: ['fe0bfdd4-a572-49aa-8821-d6995ad8d28d'],
    })
  })
})
