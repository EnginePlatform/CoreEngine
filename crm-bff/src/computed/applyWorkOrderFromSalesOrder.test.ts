import { describe, expect, it, vi } from 'vitest'
import {
  applyWorkOrderFromSalesOrder,
  firstFkFromRecord,
  orderFieldAndIdFromPayload,
  resolveOrderRelatedEntity,
  resolveTargetField,
  type ApplyWorkOrderFromSalesOrderDeps,
} from './applyWorkOrderFromSalesOrder.js'
import { SYSTEM_RECORD_ACCESS } from '../adapters/records/types.js'

describe('applyWorkOrderFromSalesOrder helpers', () => {
  it('reads order id from order_id, order, or sales_order', () => {
    expect(orderFieldAndIdFromPayload({ order_id: 'so-1' })).toEqual({
      field: 'order_id',
      id: 'so-1',
    })
    expect(orderFieldAndIdFromPayload({ order: 'so-2' })).toEqual({
      field: 'order',
      id: 'so-2',
    })
    expect(
      orderFieldAndIdFromPayload({ sales_order: { id: 'so-3' } }),
    ).toEqual({ field: 'sales_order', id: 'so-3' })
    expect(orderFieldAndIdFromPayload({})).toBeNull()
  })

  it('picks first FK from candidate fields', () => {
    expect(
      firstFkFromRecord({ patient_id: 'p-1', patient: 'p-2' }, [
        'patient',
        'patient_id',
      ]),
    ).toBe('p-2')
    expect(
      firstFkFromRecord({ account_id: { id: 'a-1' } }, [
        'account',
        'account_id',
      ]),
    ).toBe('a-1')
  })

  it('resolves target field preferring keys already on the payload', () => {
    expect(resolveTargetField({ account_id: null }, ['account', 'account_id'])).toBe(
      'account_id',
    )
    expect(resolveTargetField({}, ['patient', 'patient_id'])).toBe('patient')
  })

  it('resolves related order entity from M2O meta', () => {
    expect(
      resolveOrderRelatedEntity('order_id', [
        { fieldApiName: 'order_id', relatedEntityApiName: 'order' },
      ]),
    ).toBe('order')
    expect(resolveOrderRelatedEntity('order', [])).toBeNull()
  })
})

describe('applyWorkOrderFromSalesOrder', () => {
  function mockDeps(
    overrides: Partial<ApplyWorkOrderFromSalesOrderDeps> = {},
  ): ApplyWorkOrderFromSalesOrderDeps {
    return {
      findOne: vi.fn(async () => null),
      loadM2O: vi.fn(async () => [
        { fieldApiName: 'order_id', relatedEntityApiName: 'order' },
      ]),
      entityExists: vi.fn(async () => true),
      ...overrides,
    }
  }

  it('no-ops when Order is empty', async () => {
    const deps = mockDeps()
    const result = await applyWorkOrderFromSalesOrder(
      { name: 'WO' },
      SYSTEM_RECORD_ACCESS,
      deps,
    )
    expect(result).toEqual({ name: 'WO' })
    expect(deps.findOne).not.toHaveBeenCalled()
  })

  it('no-ops when order entity is missing', async () => {
    const deps = mockDeps({
      entityExists: vi.fn(async () => false),
    })
    const result = await applyWorkOrderFromSalesOrder(
      { order_id: 'so-1' },
      SYSTEM_RECORD_ACCESS,
      deps,
    )
    expect(result).toEqual({ order_id: 'so-1' })
    expect(deps.findOne).not.toHaveBeenCalled()
  })

  it('copies patient and account from the linked order via order_id', async () => {
    const findOne = vi.fn(async () => ({
      id: 'so-1',
      patient: 'pat-1',
      account: { id: 'acc-1' },
    }))
    const deps = mockDeps({ findOne })

    const result = await applyWorkOrderFromSalesOrder(
      { order_id: 'so-1', work_order_status_id: 'draft' },
      SYSTEM_RECORD_ACCESS,
      deps,
    )

    expect(findOne).toHaveBeenCalledWith(
      'order',
      'so-1',
      ['id', 'patient', 'patient_id', 'account', 'account_id'],
      SYSTEM_RECORD_ACCESS,
    )
    expect(result).toEqual({
      order_id: 'so-1',
      work_order_status_id: 'draft',
      patient: 'pat-1',
      account: 'acc-1',
    })
  })

  it('on update fillEmptyOnly uses existing order_id and skips filled fields', async () => {
    const deps = mockDeps({
      findOne: vi.fn(async () => ({
        id: 'so-1',
        patient: 'pat-1',
        account: 'acc-1',
      })),
    })

    const result = await applyWorkOrderFromSalesOrder(
      { work_order_status_id: 'draft', patient: null },
      SYSTEM_RECORD_ACCESS,
      deps,
      {
        fillEmptyOnly: true,
        existing: {
          id: 'wo-1',
          order_id: 'so-1',
          account: 'acc-keep',
          patient: null,
        },
      },
    )

    expect(result).toEqual({
      work_order_status_id: 'draft',
      patient: 'pat-1',
    })
  })
})
