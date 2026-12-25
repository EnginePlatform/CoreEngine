import { bridgeReadItems } from '@/core/graphql/itemsBridge'
import {
  buildListFilter,
  isApplicableFilterCondition,
  type ListFilterConditionInput,
} from '@/core/listFilterUtils'
import type { ListFilterRelatedListRef } from '@/modules/config/services/listFilterSettings'

/** Stable key for conditions that share the same related-list / sibling scope. */
export function relatedListScopeKey(
  relatedList: ListFilterRelatedListRef | null | undefined,
): string | null {
  if (!relatedList?.collection?.trim() || !relatedList.parentField?.trim()) {
    return null
  }
  return [
    relatedList.linkKind ?? (relatedList.relatedField ? 'shared' : 'reverse'),
    relatedList.collection.trim(),
    relatedList.parentField.trim(),
    relatedList.relatedField?.trim() ?? '',
  ].join('|')
}

export function sameRelatedListScope(
  left?: ListFilterRelatedListRef | null,
  right?: ListFilterRelatedListRef | null,
): boolean {
  const a = relatedListScopeKey(left)
  const b = relatedListScopeKey(right)
  return Boolean(a && b && a === b)
}

function relatedFkId(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'string' || typeof value === 'number') {
    const text = String(value).trim()
    return text || null
  }
  if (typeof value === 'object' && value !== null && 'id' in value) {
    return relatedFkId((value as { id: unknown }).id)
  }
  return null
}

/**
 * When sibling related-list filter values are set (e.g. Equipment Set = Covid express),
 * resolve allowed option ids for another M2O on the same sibling entity
 * (e.g. Test ids from Equipment Test rows for that set).
 *
 * Returns:
 * - `null` — no sibling constraint (show all options)
 * - `[]` — constrained but no matching rows
 * - id list — restrict AutoComplete to these ids
 */
export async function resolveRelatedListCascadeAllowedIds(options: {
  /** Sibling / related-list entity (e.g. equipment_test). */
  siblingCollection: string
  /** M2O field on the sibling whose values become picker ids (e.g. test). */
  targetField: string
  /** Other conditions on the sibling entity that already have values. */
  siblingConditions: ListFilterConditionInput[]
}): Promise<Array<string | number> | null> {
  const siblingCollection = options.siblingCollection.trim()
  const targetField = options.targetField.trim().split('.')[0] ?? ''
  if (!siblingCollection || !targetField) return null

  const applicable = options.siblingConditions.filter(
    (condition) =>
      isApplicableFilterCondition(condition)
      && condition.operator !== '_some'
      && condition.operator !== '_none'
      && condition.field !== '_records',
  )
  if (!applicable.length) return null

  const filter = buildListFilter(applicable, 'and')
  if (!filter || Object.keys(filter).length === 0) return null

  const rows = await bridgeReadItems(siblingCollection, {
    filter,
    fields: ['id', targetField],
    limit: 500,
  })

  const ids: Array<string | number> = []
  const seen = new Set<string>()
  for (const row of rows) {
    const id = relatedFkId(row[targetField])
    if (!id || seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
}
