import { triggerFlow } from '@/core/graphql/flowsProxy'
import type { ListViewAction } from '@/interfaces'

/**
 * Trigger an External Flow for a list toolbar Action.
 * Payload always includes collection + recordIds (+ optional full records).
 */
export async function triggerListFlowAction(
  action: ListViewAction,
  collection: string,
  recordIds: string[],
  options?: { records?: Record<string, unknown>[] },
): Promise<unknown> {
  const webhook = action.flow?.webhook?.trim()
  if (!webhook) {
    throw new Error('Connection is not configured for this action.')
  }

  const payload: Record<string, unknown> = {
    action: {
      id: action.id,
      label: action.label,
    },
    collection,
    recordIds,
    recordScope: action.recordScope === 'visible' ? 'visible' : 'filtered',
  }

  if (action.flow?.includeRecords === true && options?.records) {
    payload.records = options.records
  }

  return triggerFlow(webhook, payload)
}
