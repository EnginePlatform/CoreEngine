import type { DocEngineFilterPair, RelationDefinition } from '@/interfaces'
import { bridgeReadItem } from '@/core/graphql/itemsBridge'
import { relatedCollectionForCollectionField } from '@/core/relationHelpers'
import { getCachedRelations } from '@/modules/entities/services/collectionSchema'
import { parseDocTemplateProfileId } from './docTemplateRole'

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

/** Extract a UUID/string id from a scalar or M2O object. */
export function coerceRecordId(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value === 'string' || typeof value === 'number') {
    const id = String(value).trim()
    return id || null
  }
  const obj = asRecord(value)
  if (!obj) return null
  if (obj.id !== undefined && obj.id !== null && obj.id !== '') {
    return String(obj.id)
  }
  return null
}

async function relatedCollectionForField(
  collection: string | null | undefined,
  field: string,
): Promise<string | null> {
  if (!collection) return null
  const relations = (await getCachedRelations()) as RelationDefinition[]
  const related = relatedCollectionForCollectionField(relations, collection, field)
  return related.trim() || null
}

async function readRelatedRow(
  collection: string,
  id: string,
  fields: string[],
): Promise<Record<string, unknown> | null> {
  try {
    return (await bridgeReadItem(collection, id, { fields })) as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * Resolve a dotted field path on a host record.
 * Nested M2O hops (`equipment_set.equipment_id.report`) fetch related rows when
 * only FK ids are present on the record.
 */
export async function resolveRecordFieldValue(
  record: Record<string, unknown> | null | undefined,
  recordField: string,
  hostCollection?: string | null,
): Promise<unknown> {
  const path = recordField
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean)
  if (!path.length || !record) return null

  let current: Record<string, unknown> | null = record
  let collection = hostCollection?.trim() || null

  for (let index = 0; index < path.length; index += 1) {
    if (!current) return null
    const key = path[index]!
    const value = current[key]
    const isLeaf = index === path.length - 1
    if (isLeaf) {
      if (value !== undefined && value !== null && value !== '') return value
      // Preserve one-hop DocEngine filter behavior when the related row is expanded
      // but the leaf field is empty.
      if (path.length === 2 && current.id) return current.id
      return value ?? null
    }

    const nextKey = path[index + 1]!
    const expanded = asRecord(value)
    if (expanded && expanded[nextKey] !== undefined) {
      current = expanded
      collection = (await relatedCollectionForField(collection, key)) || collection
      continue
    }

    const relatedId = coerceRecordId(value)
    const relatedCollection = await relatedCollectionForField(collection, key)
    if (!relatedId || !relatedCollection) return null
    const nextField = path[index + 1]!
    const row = await readRelatedRow(relatedCollection, relatedId, [
      'id',
      nextField,
      `${nextField}.id`,
    ])
    if (!row) return null
    current = row
    collection = relatedCollection
  }

  return null
}

/**
 * Collect profile ids from DocEngine filter pairs that target `profile`.
 * Returns `undefined` when no profile pairs are configured (skip filtering).
 */
export async function resolveDocEngineProfileIds(
  filters: DocEngineFilterPair[],
  record: Record<string, unknown> | null | undefined,
  hostCollection?: string | null,
): Promise<string[] | undefined> {
  const profilePairs = filters.filter(
    (pair) => pair.templateField === 'profile' && pair.recordField.trim(),
  )
  if (!profilePairs.length) return undefined

  const ids = new Set<string>()
  for (const pair of profilePairs) {
    const value = await resolveRecordFieldValue(
      record,
      pair.recordField,
      hostCollection,
    )
    const id = coerceRecordId(value) ?? parseDocTemplateProfileId(value as never)
    if (id) ids.add(id)
  }
  return [...ids]
}
