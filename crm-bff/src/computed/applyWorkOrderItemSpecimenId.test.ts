import { describe, expect, it, vi } from 'vitest'
import {
  applyWorkOrderItemSpecimenId,
  buildSpecimenId,
  firstFkFromPayload,
  readName,
  type ApplyWorkOrderItemSpecimenIdDeps,
} from './applyWorkOrderItemSpecimenId.js'
import { SYSTEM_RECORD_ACCESS } from '../adapters/records/types.js'

describe('applyWorkOrderItemSpecimenId helpers', () => {
  it('builds specimen id from work order + specimen names', () => {
    expect(buildSpecimenId('0009', '003')).toBe('0009003')
  })

  it('reads FKs and names', () => {
    expect(
      firstFkFromPayload({ work_order_id: 'wo-1', specimen: { id: 'sp-1' } }, [
        'work_order_id',
        'work_order',
      ]),
    ).toBe('wo-1')
    expect(
      firstFkFromPayload({ specimen: { id: 'sp-1' } }, ['specimen']),
    ).toBe('sp-1')
    expect(readName({ name: ' 003 ' })).toBe('003')
    expect(readName({})).toBeNull()
  })
})

describe('applyWorkOrderItemSpecimenId', () => {
  function mockDeps(
    overrides: Partial<ApplyWorkOrderItemSpecimenIdDeps> = {},
  ): ApplyWorkOrderItemSpecimenIdDeps {
    return {
      entityExists: vi.fn(async () => true),
      findOne: vi.fn(async (entity) => {
        if (entity === 'work_order') return { id: 'wo-1', name: '0009' }
        if (entity === 'specimen') return { id: 'sp-1', name: '003' }
        return null
      }),
      ...overrides,
    }
  }

  it('no-ops when work order or specimen is missing', async () => {
    const deps = mockDeps()
    const result = await applyWorkOrderItemSpecimenId(
      { test_id: 't-1' },
      SYSTEM_RECORD_ACCESS,
      deps,
    )
    expect(result).toEqual({ test_id: 't-1' })
    expect(deps.findOne).not.toHaveBeenCalled()
  })

  it('no-ops when specimen_id is already set on create', async () => {
    const deps = mockDeps()
    const result = await applyWorkOrderItemSpecimenId(
      {
        work_order_id: 'wo-1',
        specimen: 'sp-1',
        specimen_id: 'manual',
      },
      SYSTEM_RECORD_ACCESS,
      deps,
    )
    expect(result.specimen_id).toBe('manual')
    expect(deps.findOne).not.toHaveBeenCalled()
  })

  it('sets specimen_id from work order name + specimen name', async () => {
    const deps = mockDeps()
    const result = await applyWorkOrderItemSpecimenId(
      {
        work_order_id: 'wo-1',
        specimen: 'sp-1',
        test_id: 't-1',
      },
      SYSTEM_RECORD_ACCESS,
      deps,
    )
    expect(result).toEqual({
      work_order_id: 'wo-1',
      specimen: 'sp-1',
      test_id: 't-1',
      specimen_id: '0009003',
    })
  })

  it('on update fillEmptyOnly uses existing FKs and skips filled specimen_id', async () => {
    const deps = mockDeps()
    const skipped = await applyWorkOrderItemSpecimenId(
      { note: 'x' },
      SYSTEM_RECORD_ACCESS,
      deps,
      {
        fillEmptyOnly: true,
        existing: {
          work_order_id: 'wo-1',
          specimen: 'sp-1',
          specimen_id: '0009003',
        },
      },
    )
    expect(skipped).toEqual({ note: 'x' })

    const filled = await applyWorkOrderItemSpecimenId(
      { note: 'x', specimen_id: null },
      SYSTEM_RECORD_ACCESS,
      deps,
      {
        fillEmptyOnly: true,
        existing: {
          work_order_id: 'wo-1',
          specimen: 'sp-1',
          specimen_id: null,
        },
      },
    )
    expect(filled).toEqual({ note: 'x', specimen_id: '0009003' })
  })
})
