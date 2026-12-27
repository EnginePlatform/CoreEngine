import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RelationDefinition } from '@/interfaces'

const relations: RelationDefinition[] = [
  {
    collection: 'worklist',
    field: 'equipment_set',
    related_collection: 'equipment_set',
    meta: {
      kind: 'M2O',
      many_collection: 'worklist',
      many_field: 'equipment_set',
      one_collection: 'equipment_set',
    },
  },
  {
    collection: 'equipment_set',
    field: 'equipment_id',
    related_collection: 'equipment',
    meta: {
      kind: 'M2O',
      many_collection: 'equipment_set',
      many_field: 'equipment_id',
      one_collection: 'equipment',
    },
  },
]

const bridgeReadItem = vi.fn()

vi.mock('@/core/graphql/itemsBridge', () => ({
  bridgeReadItem: (...args: unknown[]) => bridgeReadItem(...args),
}))

vi.mock('@/modules/entities/services/collectionSchema', () => ({
  getCachedRelations: async () => relations,
}))

describe('resolveRecordFieldValue', () => {
  beforeEach(() => {
    bridgeReadItem.mockReset()
  })

  it('reads a direct field on the host record', async () => {
    const { resolveRecordFieldValue } = await import('./docEngineRecordFilters')
    await expect(
      resolveRecordFieldValue({ report: 'tmpl-1' }, 'report', 'equipment'),
    ).resolves.toBe('tmpl-1')
  })

  it('walks two M2O hops when only FK ids are stored', async () => {
    bridgeReadItem.mockImplementation(async (collection: string, id: string) => {
      if (collection === 'equipment_set' && id === 'set-1') {
        return { id: 'set-1', equipment_id: 'eq-1' }
      }
      if (collection === 'equipment' && id === 'eq-1') {
        return { id: 'eq-1', report: 'tmpl-worklist' }
      }
      throw new Error(`unexpected ${collection}/${id}`)
    })

    const { resolveRecordFieldValue } = await import('./docEngineRecordFilters')
    await expect(
      resolveRecordFieldValue(
        { equipment_set: 'set-1' },
        'equipment_set.equipment_id.report',
        'worklist',
      ),
    ).resolves.toBe('tmpl-worklist')
    expect(bridgeReadItem).toHaveBeenCalledWith(
      'equipment_set',
      'set-1',
      expect.objectContaining({
        fields: ['id', 'equipment_id', 'equipment_id.id'],
      }),
    )
    expect(bridgeReadItem).toHaveBeenCalledWith(
      'equipment',
      'eq-1',
      expect.objectContaining({
        fields: ['id', 'report', 'report.id'],
      }),
    )
  })

  it('returns null when a hop is empty', async () => {
    const { resolveRecordFieldValue } = await import('./docEngineRecordFilters')
    await expect(
      resolveRecordFieldValue(
        { equipment_set: null },
        'equipment_set.equipment_id.report',
        'worklist',
      ),
    ).resolves.toBeNull()
    expect(bridgeReadItem).not.toHaveBeenCalled()
  })
})
