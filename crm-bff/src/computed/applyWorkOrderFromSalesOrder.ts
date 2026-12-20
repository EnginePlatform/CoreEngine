/**
 * On Work Order create/update: when Order is set, copy Patient and Account
 * from that Order onto the Work Order payload.
 *
 * Tenant field api_names (lab): work_order.order_id → order; order.patient /
 * order.account → work_order.patient / work_order.account.
 */
import type { RecordAccess } from '../adapters/records/types.js'
import {
  fkIdFromValue,
  loadM2ORelations,
  readRecordField,
  type M2ORelationMeta,
} from '../adapters/records/relations.js'

export const WORK_ORDER_ENTITY = 'work_order'

/** M2O on work_order pointing at Order (label: Order). */
export const ORDER_FIELD_CANDIDATES = [
  'order_id',
  'order',
  'sales_order',
  'sales_order_id',
] as const

const PATIENT_FIELD_CANDIDATES = ['patient', 'patient_id'] as const
const ACCOUNT_FIELD_CANDIDATES = ['account', 'account_id'] as const

export type ApplyWorkOrderFromSalesOrderDeps = {
  findOne: (
    entity: string,
    id: string,
    fields: string[] | null,
    access: RecordAccess,
  ) => Promise<Record<string, unknown> | null>
  loadM2O: (entityApiName: string) => Promise<M2ORelationMeta[]>
  entityExists: (apiName: string) => Promise<boolean>
}

export type ApplyWorkOrderFromSalesOrderOptions = {
  /**
   * When true (updates), only fill Patient/Account if the merged record does
   * not already have a value — never overwrite user edits.
   */
  fillEmptyOnly?: boolean
  /** Existing row on update — used to resolve Order when the patch omits it. */
  existing?: Record<string, unknown> | null
}

export function orderFieldAndIdFromPayload(
  data: Record<string, unknown>,
): { field: string; id: string } | null {
  for (const field of ORDER_FIELD_CANDIDATES) {
    const id = fkIdFromValue(readRecordField(data, field))
    if (id) return { field, id }
  }
  return null
}

export function firstFkFromRecord(
  record: Record<string, unknown>,
  candidates: readonly string[],
): string | null {
  for (const field of candidates) {
    const id = fkIdFromValue(readRecordField(record, field))
    if (id) return id
  }
  return null
}

/**
 * Prefer an existing key already present on the payload (so we write the same
 * api_name the form uses); otherwise the first candidate.
 */
export function resolveTargetField(
  data: Record<string, unknown>,
  candidates: readonly string[],
): string {
  for (const field of candidates) {
    if (Object.prototype.hasOwnProperty.call(data, field)) return field
    if (readRecordField(data, field) !== undefined) return field
  }
  return candidates[0]
}

export function resolveOrderRelatedEntity(
  orderField: string,
  relations: M2ORelationMeta[],
): string | null {
  const needle = orderField.trim().toLowerCase()
  for (const rel of relations) {
    if (String(rel.fieldApiName || '').trim().toLowerCase() === needle) {
      const related = String(rel.relatedEntityApiName || '').trim()
      return related || null
    }
  }
  return null
}

function isEmptyFk(value: unknown): boolean {
  return !fkIdFromValue(value)
}

/**
 * Merge Patient / Account from the linked Order into the Work Order payload.
 * No-ops when Order is empty or related entities are missing.
 */
export async function applyWorkOrderFromSalesOrder(
  data: Record<string, unknown>,
  access: RecordAccess,
  deps: ApplyWorkOrderFromSalesOrderDeps = {
    findOne: async () => null,
    loadM2O: loadM2ORelations,
    entityExists: async () => false,
  },
  options: ApplyWorkOrderFromSalesOrderOptions = {},
): Promise<Record<string, unknown>> {
  const merged: Record<string, unknown> = {
    ...(options.existing ?? {}),
    ...data,
  }
  const orderRef = orderFieldAndIdFromPayload(merged)
  if (!orderRef) return data

  const relations = await deps.loadM2O(WORK_ORDER_ENTITY)
  const salesOrderEntity = resolveOrderRelatedEntity(orderRef.field, relations)
  if (!salesOrderEntity) return data
  if (!(await deps.entityExists(salesOrderEntity))) return data

  const salesOrder = await deps.findOne(
    salesOrderEntity,
    orderRef.id,
    [
      'id',
      ...PATIENT_FIELD_CANDIDATES,
      ...ACCOUNT_FIELD_CANDIDATES,
    ],
    access,
  )
  if (!salesOrder) return data

  const patientId = firstFkFromRecord(salesOrder, PATIENT_FIELD_CANDIDATES)
  const accountId = firstFkFromRecord(salesOrder, ACCOUNT_FIELD_CANDIDATES)
  if (!patientId && !accountId) return data

  const next: Record<string, unknown> = { ...data }
  const fillEmptyOnly = options.fillEmptyOnly === true

  if (patientId) {
    const target = resolveTargetField(merged, PATIENT_FIELD_CANDIDATES)
    if (!fillEmptyOnly || isEmptyFk(readRecordField(merged, target))) {
      next[target] = patientId
    }
  }
  if (accountId) {
    const target = resolveTargetField(merged, ACCOUNT_FIELD_CANDIDATES)
    if (!fillEmptyOnly || isEmptyFk(readRecordField(merged, target))) {
      next[target] = accountId
    }
  }
  return next
}
