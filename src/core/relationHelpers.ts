import type { RelationDefinition } from '@/interfaces'

export function keysEqual(left: string, right: string): boolean {
  return normalizeKey(left) === normalizeKey(right)
}

export function relationManyCollection(
  relation: RelationDefinition | undefined,
): string {
  return relation?.meta?.many_collection ?? relation?.collection ?? ''
}

export function relationField(relation: RelationDefinition): string {
  return relation.meta?.many_field ?? relation.field
}

export function relationRelatedCollection(
  relation: RelationDefinition | undefined,
): string {
  return relation?.related_collection ?? relation?.meta?.one_collection ?? ''
}

export function relatedCollectionForCollectionField(
  relations: RelationDefinition[],
  collection: string,
  field: string,
): string {
  if (!collection || !field) return ''

  const relation = relations.find((item) =>
    keysEqual(relationManyCollection(item), collection) &&
      keysEqual(relationField(item), field),
  )
  return relationRelatedCollection(relation)
}

export function relationForChildCollection(
  relations: RelationDefinition[],
  childCollection: string,
  relatedCollection: string,
): RelationDefinition | null {
  return relations.find((relation) =>
    keysEqual(relationManyCollection(relation), childCollection) &&
      keysEqual(relationRelatedCollection(relation), relatedCollection),
  ) ?? null
}

export function childCollectionHasRelationTo(
  relations: RelationDefinition[],
  childCollection: string,
  relatedCollection: string,
): boolean {
  return Boolean(relationForChildCollection(relations, childCollection, relatedCollection))
}

/** System M2Os skipped when expanding Source → nested Child collection bridges. */
export const CHILD_LOOKUP_NESTED_SKIP_FIELDS = new Set([
  'user_created',
  'user_updated',
  'owner_id',
  'location_id',
])

/** Extra system M2Os that must not drive Bulk Insert source catalog options. */
export const BULK_INSERT_SOURCE_SKIP_FIELDS = new Set([
  ...CHILD_LOOKUP_NESTED_SKIP_FIELDS,
  'region_id',
])

export function isBulkInsertSourceSkipField(
  field: string,
  parentField = '',
  skipFields: ReadonlySet<string> = BULK_INSERT_SOURCE_SKIP_FIELDS,
): boolean {
  if (!field) return true
  if ([...skipFields].some((skip) => keysEqual(skip, field))) return true
  if (parentField && keysEqual(field, parentField)) return true
  return false
}

/**
 * Bulk Insert source candidates for `targetCollection`:
 * business M2O targets on the destination, plus peer collections that M2O to
 * those same targets. Skips audit / location / region / parent links so shared
 * Owner/Created-by FKs do not flood the picker with unrelated objects.
 */
export function bulkInsertAllowedSourceCollections(
  relations: RelationDefinition[],
  targetCollection: string,
  m2oTargets: string[],
): string[] {
  if (!targetCollection || m2oTargets.length === 0) return []

  const allowed = new Set(m2oTargets.filter(Boolean))
  for (const relation of relations) {
    const many = relationManyCollection(relation)
    const one = relationRelatedCollection(relation)
    if (
      !many ||
      !one ||
      keysEqual(many, targetCollection) ||
      !m2oTargets.some((target) => keysEqual(target, one))
    ) {
      continue
    }
    allowed.add(many)
  }

  return [...allowed]
}

/**
 * M2O targets on `sourceCollection` (e.g. test_parameter.test_id → test),
 * excluding audit / location fields.
 */
export function nestedM2ORelatedCollections(
  relations: RelationDefinition[],
  sourceCollection: string,
  skipFields: ReadonlySet<string> = CHILD_LOOKUP_NESTED_SKIP_FIELDS,
): string[] {
  if (!sourceCollection) return []
  const out: string[] = []
  for (const relation of relations) {
    if (!keysEqual(relationManyCollection(relation), sourceCollection)) continue
    const field = relationField(relation)
    if ([...skipFields].some((skip) => keysEqual(skip, field))) continue
    const related = relationRelatedCollection(relation)
    if (!related || keysEqual(related, sourceCollection)) continue
    if (out.some((entry) => keysEqual(entry, related))) continue
    out.push(related)
  }
  return out
}

export type ChildLookupBridgeHit = {
  collection: string
  /** Nested M2O target of the source that anchors this bridge; null = direct to source. */
  viaRelatedCollection: string | null
}

/**
 * Child-lookup bridge candidates: collections with an M2O to the Source entity,
 * or to a nested M2O on Source (Parameter → Test → equipment_test), and optionally
 * to the value entity (equipment_set).
 */
export function listChildLookupBridgeCollections(
  relations: RelationDefinition[],
  candidateCollections: string[],
  options: {
    currentCollection: string
    sourceCollection: string
    valueCollection?: string
  },
): ChildLookupBridgeHit[] {
  const sourceCollection = options.sourceCollection.trim()
  if (!sourceCollection) return []

  const currentCollection = options.currentCollection.trim()
  const valueCollection = String(options.valueCollection ?? '').trim()
  const nestedAnchors = nestedM2ORelatedCollections(relations, sourceCollection)
  const hits: ChildLookupBridgeHit[] = []

  for (const candidate of candidateCollections) {
    const collection = String(candidate ?? '').trim()
    if (!collection) continue
    if (currentCollection && keysEqual(collection, currentCollection)) continue
    if (keysEqual(collection, sourceCollection)) continue
    if (valueCollection && keysEqual(collection, valueCollection)) continue

    const relatesToValue =
      !valueCollection ||
      childCollectionHasRelationTo(relations, collection, valueCollection)

    if (!relatesToValue) continue

    if (childCollectionHasRelationTo(relations, collection, sourceCollection)) {
      hits.push({ collection, viaRelatedCollection: null })
      continue
    }

    const via = nestedAnchors.find((anchor) =>
      childCollectionHasRelationTo(relations, collection, anchor),
    )
    if (via) {
      hits.push({ collection, viaRelatedCollection: via })
    }
  }

  return hits
}

function normalizeKey(value: string): string {
  return value.replace(/[_\s-]/g, '').toLowerCase()
}
