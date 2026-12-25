import {
  getCachedRelations,
} from '@/modules/entities/services/collectionSchema'
import {
  relatedCollectionForCollectionField,
} from '@/core/relationHelpers'
import type { RelationDefinition } from '@/interfaces'
import { listFilterableFields, type FilterableField } from './listFilterSettings'

export interface AutomationSetFieldOption {
  label: string
  value: string
}

const SKIP_RELATED_FIELDS = new Set([
  'id',
  'user_created',
  'user_updated',
  'date_created',
  'date_updated',
  'owner_id',
])

/**
 * Set-field picker options: own fields plus one M2O hop
 * (`item.test_status_id`).
 */
export async function listAutomationSetFieldOptions(
  collection: string,
  ownOptions: AutomationSetFieldOption[],
): Promise<AutomationSetFieldOption[]> {
  const relations = (await getCachedRelations()) as RelationDefinition[]
  const nested: AutomationSetFieldOption[] = []

  for (const option of ownOptions) {
    const related =
      relatedCollectionForCollectionField(relations, collection, option.value) ||
      ''
    if (!related) continue
    let relatedFields: FilterableField[] = []
    try {
      relatedFields = await listFilterableFields(related)
    } catch {
      continue
    }
    for (const child of relatedFields) {
      if (SKIP_RELATED_FIELDS.has(child.field)) continue
      nested.push({
        label: `${option.label} / ${child.label} (${option.value}.${child.field})`,
        value: `${option.value}.${child.field}`,
      })
    }
  }

  return [...ownOptions, ...nested]
}

export function splitAutomationSetFieldPath(
  field: string,
): { root: string; leaf: string } | null {
  const trimmed = field.trim()
  const dot = trimmed.indexOf('.')
  if (dot <= 0 || dot === trimmed.length - 1) return null
  const root = trimmed.slice(0, dot).trim()
  const leaf = trimmed.slice(dot + 1).trim()
  if (!root || !leaf || leaf.includes('.')) return null
  return { root, leaf }
}
