/**
 * On Work Order Item create: set specimen_id = WorkOrder.name + Specimen.name
 * (e.g. WO "0009" + Specimen "003" / SERUM → "0009003").
 */
import type { RecordAccess } from '../adapters/records/types.js'
import {
  fkIdFromValue,
  readRecordField,
} from '../adapters/records/relations.js'

export const WORK_ORDER_ITEM_ENTITY = 'work_order_item'

const WORK_ORDER_ENTITY = 'work_order'
const SPECIMEN_ENTITY = 'specimen'

const WORK_ORDER_FK_CANDIDATES = ['work_order_id', 'work_order'] as const
const SPECIMEN_FK_CANDIDATES = ['specimen'] as const
const SPECIMEN_ID_FIELD = 'specimen_id'

export type ApplyWorkOrderItemSpecimenIdDeps = {
  findOne: (
    entity: string,
    id: string,
    fields: string[] | null,
    access: RecordAccess,
  ) => Promise<Record<string, unknown> | null>
  entityExists: (apiName: string) => Promise<boolean>
}

export type ApplyWorkOrderItemSpecimenIdOptions = {
  /** When true (updates), only set specimen_id if currently empty. */
  fillEmptyOnly?: boolean
  existing?: Record<string, unknown> | null
}

export function firstFkFromPayload(
  data: Record<string, unknown>,
  candidates: readonly string[],
): string | null {
  for (const field of candidates) {
    const id = fkIdFromValue(readRecordField(data, field))
    if (id) return id
  }
  return null
}

export function readName(record: Record<string, unknown>): string | null {
  const raw = readRecordField(record, 'name')
  if (raw == null) return null
  const name = String(raw).trim()
  return name || null
}

export function buildSpecimenId(
  workOrderName: string,
  specimenName: string,
): string {
  return `${workOrderName}${specimenName}`
}

function isBlank(value: unknown): boolean {
  if (value == null) return true
  return String(value).trim() === ''
}

/**
 * Fill work_order_item.specimen_id from Work Order name + Specimen name.
 * Skips when FKs/names are missing, or when specimen_id is already set
 * (create: payload value wins; update fillEmptyOnly: keep existing).
 */
export async function applyWorkOrderItemSpecimenId(
  data: Record<string, unknown>,
  access: RecordAccess,
  deps: ApplyWorkOrderItemSpecimenIdDeps,
  options: ApplyWorkOrderItemSpecimenIdOptions = {},
): Promise<Record<string, unknown>> {
  const merged: Record<string, unknown> = {
    ...(options.existing ?? {}),
    ...data,
  }
  const fillEmptyOnly = options.fillEmptyOnly === true

  if (fillEmptyOnly) {
    if (!isBlank(readRecordField(merged, SPECIMEN_ID_FIELD))) return data
  } else if (!isBlank(readRecordField(data, SPECIMEN_ID_FIELD))) {
    return data
  }

  const workOrderId = firstFkFromPayload(merged, WORK_ORDER_FK_CANDIDATES)
  const specimenFk = firstFkFromPayload(merged, SPECIMEN_FK_CANDIDATES)
  if (!workOrderId || !specimenFk) return data

  for (const apiName of [WORK_ORDER_ENTITY, SPECIMEN_ENTITY]) {
    if (!(await deps.entityExists(apiName))) return data
  }

  const [workOrder, specimen] = await Promise.all([
    deps.findOne(WORK_ORDER_ENTITY, workOrderId, ['id', 'name'], access),
    deps.findOne(SPECIMEN_ENTITY, specimenFk, ['id', 'name'], access),
  ])
  const workOrderName = workOrder ? readName(workOrder) : null
  const specimenName = specimen ? readName(specimen) : null
  if (!workOrderName || !specimenName) return data

  return {
    ...data,
    [SPECIMEN_ID_FIELD]: buildSpecimenId(workOrderName, specimenName),
  }
}
