import { triggerFlow } from '@/core/graphql/flowsProxy'
import type { ListViewAction } from '@/interfaces'
import type { FilterLogic, ListFilterCondition } from '@/modules/config/services/listFilterSettings'

export interface ListFlowFilterCondition {
  id?: string
  field: string
  label?: string
  operator?: string
  value: unknown
  relatedList?: {
    collection?: string
    parentField?: string
    relatedField?: string
    linkKind?: string
  }
}

export interface ListFlowActionOptions {
  records?: Record<string, unknown>[]
  filterConditions?: Array<ListFilterCondition | ListFlowFilterCondition>
  filterLogic?: FilterLogic
  filter?: Record<string, unknown> | null
}

function scalarFilterValue(value: unknown): unknown {
  if (value == null || value === '') return null
  if (Array.isArray(value)) {
    const items = value
      .map((entry) => scalarFilterValue(entry))
      .filter((entry) => entry != null && entry !== '')
    return items.length ? items : null
  }
  if (typeof value === 'object') {
    const record = value as { id?: unknown; value?: unknown }
    if (record.id != null && record.id !== '') return record.id
    if (record.value != null && record.value !== '') return record.value
  }
  return value
}

/**
 * Current list-filter values sent with a list External Flow.
 * Related-list fields keep their own names (`equipment_set`, `test`).
 */
export function buildListFlowParameters(
  conditions: Array<ListFilterCondition | ListFlowFilterCondition> | undefined,
): Record<string, unknown> {
  const parameters: Record<string, unknown> = {}
  for (const condition of conditions ?? []) {
    const field = String(condition.field || '').trim()
    if (!field) continue
    const value = scalarFilterValue(condition.value)
    if (value == null || value === '') continue
    parameters[field] = value
  }
  return parameters
}

export function buildListFlowFilters(
  conditions: Array<ListFilterCondition | ListFlowFilterCondition> | undefined,
): ListFlowFilterCondition[] {
  const filters: ListFlowFilterCondition[] = []
  for (const condition of conditions ?? []) {
    const field = String(condition.field || '').trim()
    if (!field) continue
    const value = scalarFilterValue(condition.value)
    if (value == null || value === '') continue
    filters.push({
      id: condition.id,
      field,
      label: condition.label,
      operator: condition.operator,
      value,
      ...(condition.relatedList
        ? {
            relatedList: {
              collection: condition.relatedList.collection,
              parentField: condition.relatedList.parentField,
              relatedField: condition.relatedList.relatedField,
              linkKind: condition.relatedList.linkKind,
            },
          }
        : {}),
    })
  }
  return filters
}

/**
 * Trigger an External Flow for a list toolbar Action.
 * Payload includes collection + recordIds, plus current filter parameters
 * such as Equipment and Test when those list filters have values.
 */
export async function triggerListFlowAction(
  action: ListViewAction,
  collection: string,
  recordIds: string[],
  options?: ListFlowActionOptions,
): Promise<unknown> {
  const webhook = action.flow?.webhook?.trim()
  if (!webhook) {
    throw new Error('Connection is not configured for this action.')
  }

  const parameters = buildListFlowParameters(options?.filterConditions)
  const filters = buildListFlowFilters(options?.filterConditions)
  const payload: Record<string, unknown> = {
    action: {
      id: action.id,
      label: action.label,
    },
    collection,
    recordIds,
    recordScope: action.recordScope === 'visible' ? 'visible' : 'filtered',
    parameters,
    filters,
    filterLogic: options?.filterLogic ?? 'and',
    filter: options?.filter ?? null,
    ...parameters,
  }

  if (action.flow?.includeRecords === true && options?.records) {
    payload.records = options.records
  }

  return triggerFlow(webhook, payload)
}
