import {
  resolveRelatedTransferValue,
  type RelatedTransferResolveContext,
} from '@/core/relatedTransferResolver'
import {
  keysEqual,
  relatedCollectionForCollectionField,
  relationField,
  relationManyCollection,
} from '@/core/relationHelpers'
import { readPath, resolveRecordKey, setPathValue } from '@/core/utils/object'
import type { RelatedTransferSettings, RelationDefinition } from '@/interfaces'
import {
  formatDisplayValue,
  relatedRecordFallbackLabel,
  scalarId,
} from '@/modules/entities/utils/recordDisplay'
import {
  collectSourceTokenFields,
  lookupFilterTokens,
} from '@/modules/entities/utils/relatedTransferFilters'
import {
  resolveFlatFieldPath,
} from '@/modules/entities/utils/relatedTransferSchema'
import {
  isFieldM2M,
  m2mJunctionFieldName,
  m2mValueToOptions,
} from '@/modules/entities/utils/m2mSchema'
import type { FieldDefinition } from '@/interfaces'
import type { LookupSelectOption, TransferRow, TranslateFn } from '@/modules/entities/components/related-transfer/types'
import { LOOKUP_SOURCE_COLUMN_PREFIX } from '@/modules/entities/components/related-transfer/types'

export function formatTransferValue(value: unknown): string {
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    // Labeled M2O cell from loadTargetRows / pendingRelationValue — never
    // JSON.stringify the stub (Selected panel was showing {"__crmValueType":...}).
    if (record.__crmValueType === 'm2o') {
      const id = record.id == null || record.id === '' ? '' : String(record.id)
      const rawLabel = record.label
      const label =
        rawLabel == null || typeof rawLabel === 'object'
          ? ''
          : String(rawLabel).trim()
      if (label && label !== id) return label
      return '-'
    }
    const fallback = relatedRecordFallbackLabel(record, record.id)
    if (fallback && fallback !== String(record.id ?? '')) return fallback
    return fallback || formatDisplayValue(value, { emptyValue: '-' })
  }
  return formatDisplayValue(value, { emptyValue: '-' })
}

function payloadHasField(payload: Record<string, unknown>, field: string): boolean {
  return Object.keys(payload).some((key) => keysEqual(key, field))
}

function copySourceFieldValue(
  sourceRecord: Record<string, unknown>,
  sourceField: string,
): unknown {
  if (sourceField.includes('.')) {
    const resolved = resolveRelatedTransferValue(`$source.${sourceField}`, { sourceRecord })
    if (resolved && typeof resolved === 'object') return scalarId(resolved) ?? resolved
    return resolved
  }
  const sourceKey = resolveRecordKey(sourceRecord, sourceField) ?? sourceField
  return sourceRecord[sourceKey]
}

/**
 * When destination columns are not explicitly mapped, copy same-named source
 * fields (e.g. opportunity_item.price ← item_price.price).
 */
function applyMatchingSourceColumnCopies(
  payload: Record<string, unknown>,
  currentSettings: RelatedTransferSettings,
  sourceRecord: Record<string, unknown>,
  context: {
    parentField: string
  },
): void {
  const targetSettings = currentSettings.target
  const mappedTargets = Object.keys(currentSettings.mapping?.copyFromSource ?? {})

  for (const column of targetSettings.columns ?? []) {
    const targetField = column.field?.trim()
    if (!targetField) continue
    if (targetSettings.itemField && keysEqual(targetField, targetSettings.itemField)) continue
    if (context.parentField && keysEqual(targetField, context.parentField)) continue
    if (mappedTargets.some((field) => keysEqual(field, targetField))) continue
    if (payloadHasField(payload, targetField)) continue

    const value = copySourceFieldValue(sourceRecord, targetField)
    if (value === undefined || value === null || value === '') continue
    payload[targetField] = value
  }
}

export type RelatedTransferPayloadContext = {
  parentRecord: Record<string, unknown>
  parentId: string | number | undefined
  parentField: string
  sourcePrimaryKey: string
  /** Source item collection api name (e.g. item_price). */
  sourceCollection?: string
  /** Related collection for target.itemField (e.g. item when itemField is item_id). */
  itemFieldRelatedCollection?: string
  /** Source field → related collection for M2O peers on the source row. */
  sourceRelationCollections?: Map<string, string>
}

/**
 * Resolve the value written to target.itemField.
 * - Lineage: when itemField points at the source collection, use the source row PK
 *   (quote_item.opportunity_item ← opportunity_item.id).
 * - Catalog peer: when source is a bridge (item_price) and itemField points at a
 *   different collection (item), copy the matching source M2O (item_price.item).
 */
export function resolveItemFieldLinkValue(
  sourceRecord: Record<string, unknown>,
  itemField: string,
  context: RelatedTransferPayloadContext,
  copyFromSource?: Record<string, string>,
): string | number | null {
  const pkKey =
    resolveRecordKey(sourceRecord, context.sourcePrimaryKey) ??
    context.sourcePrimaryKey
  const sourcePk = scalarId(sourceRecord[pkKey])

  const related = context.itemFieldRelatedCollection?.trim() || ''
  const sourceCollection = context.sourceCollection?.trim() || ''
  if (!related || !sourceCollection || keysEqual(related, sourceCollection)) {
    return sourcePk
  }

  const matches = [...(context.sourceRelationCollections ?? new Map()).entries()]
    .filter(([, relatedCollection]) => keysEqual(relatedCollection, related))

  const mapped = Object.entries(copyFromSource ?? {})
    .find(([field]) => keysEqual(field, itemField))?.[1]
    ?.trim()
  const mappedMatch = mapped
    ? matches.find(([field]) => keysEqual(field, mapped))
    : undefined
  const sameNamed = matches.find(([field]) => keysEqual(field, itemField))
  const sourceField = mappedMatch?.[0] ?? sameNamed?.[0] ?? matches[0]?.[0]

  const candidates = [
    sourceField,
    mapped && !keysEqual(mapped, context.sourcePrimaryKey) ? mapped : undefined,
    itemField,
    'item',
    'item_id',
  ].filter((field): field is string => Boolean(field))

  for (const candidate of candidates) {
    if (keysEqual(candidate, context.sourcePrimaryKey)) continue
    const sourceKey = resolveRecordKey(sourceRecord, candidate) ?? candidate
    if (keysEqual(sourceKey, pkKey)) continue
    const id = scalarId(sourceRecord[sourceKey])
    if (id !== null && String(id) !== String(sourcePk ?? '')) {
      return id
    }
  }

  return sourcePk
}

function applyItemFieldLink(
  payload: Record<string, unknown>,
  currentSettings: RelatedTransferSettings,
  sourceRecord: Record<string, unknown>,
  context: RelatedTransferPayloadContext,
): void {
  const itemField = currentSettings.target.itemField?.trim()
  if (!itemField) return
  const linkedId = resolveItemFieldLinkValue(
    sourceRecord,
    itemField,
    context,
    currentSettings.mapping?.copyFromSource,
  )
  if (linkedId !== null) {
    payload[itemField] = linkedId
  }
}

/** Strip display-only M2O stubs so creates receive scalar FKs. */
export function sanitizeTransferCreatePayload(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = {}
  for (const [field, value] of Object.entries(payload)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const record = value as Record<string, unknown>
      if (record.__crmValueType === 'm2o') {
        const id = scalarId(record.id)
        if (id !== null) {
          next[field] = id
          continue
        }
      }
    }
    next[field] = value
  }
  return next
}

export function buildCreatePayload(
  currentSettings: RelatedTransferSettings,
  sourceRecord: Record<string, unknown>,
  context: RelatedTransferPayloadContext,
): Record<string, unknown> {
  const mapping = currentSettings.mapping
  const payload: Record<string, unknown> = {}

  for (const [field, value] of Object.entries(mapping?.defaults ?? {})) {
    payload[field] = resolveRelatedTransferValue(value, {
      parentRecord: context.parentRecord,
      parentId: context.parentId,
      sourceRecord,
      sourcePrimaryKey: context.sourcePrimaryKey,
    })
  }

  for (const [targetField, sourceField] of Object.entries(mapping?.copyFromSource ?? {})) {
    if (!sourceField) continue
    const value = copySourceFieldValue(sourceRecord, sourceField)
    // Skip empty copies so later fallbacks (e.g. item.base_price) can fill.
    if (value === undefined || value === null || value === '') continue
    payload[targetField] = value
  }

  for (const [field, value] of Object.entries(mapping?.values ?? {})) {
    payload[field] = resolveRelatedTransferValue(value, {
      parentRecord: context.parentRecord,
      parentId: context.parentId,
      sourceRecord,
      sourcePrimaryKey: context.sourcePrimaryKey,
    })
  }

  applyMatchingSourceColumnCopies(payload, currentSettings, sourceRecord, {
    parentField: context.parentField,
  })

  if (context.parentField) {
    payload[context.parentField] = context.parentId
  }
  applyItemFieldLink(payload, currentSettings, sourceRecord, context)

  return payload
}

export function buildPendingPayload(
  currentSettings: RelatedTransferSettings,
  row: TransferRow,
  payloadContext: RelatedTransferPayloadContext,
): Record<string, unknown> {
  const sourceRecord = row.source
  if (!sourceRecord) {
    return sanitizeTransferCreatePayload(row.draft ?? {})
  }

  const payload = {
    ...buildCreatePayload(currentSettings, sourceRecord, payloadContext),
    ...(row.draft ?? {}),
  }
  // Re-pin after draft merge so a stale source-PK draft cannot win over catalog M2O.
  applyItemFieldLink(payload, currentSettings, sourceRecord, payloadContext)
  return sanitizeTransferCreatePayload(payload)
}

export function isEmptyTransferValue(value: unknown): boolean {
  return value === undefined || value === null || value === ''
}

/**
 * Fill empty draft fields from Setup `defaultFromParent` paths like `item.base_price`
 * when Batch insert copied a null/missing value from the source row.
 */
export async function fillEmptyDefaultFromParentFields(
  _collection: string,
  draft: Record<string, unknown>,
  definitions: FieldDefinition[],
  readRelated: (
    relatedCollection: string,
    id: string | number,
    fields: string[],
  ) => Promise<Record<string, unknown> | null>,
  relatedCollectionForField: (field: string) => string,
): Promise<Record<string, unknown>> {
  const next = { ...draft }
  const byRelation = new Map<string, Array<{ targetField: string; sourceField: string }>>()

  for (const definition of definitions) {
    const options = definition.meta?.options
    if (!options || typeof options !== 'object') continue
    const raw = (options as Record<string, unknown>).defaultFromParent
    const source = typeof raw === 'string' ? raw.trim() : ''
    if (!source || !definition.field) continue
    if (!isEmptyTransferValue(next[definition.field])) continue

    const dot = source.indexOf('.')
    if (dot <= 0) continue
    const relationField = source.slice(0, dot).trim()
    const sourceField = source.slice(dot + 1).trim()
    if (!relationField || !sourceField) continue
    if (isEmptyTransferValue(next[relationField])) continue

    const list = byRelation.get(relationField) ?? []
    list.push({ targetField: definition.field, sourceField })
    byRelation.set(relationField, list)
  }

  for (const [relationField, pairs] of byRelation) {
    const relatedCollection = relatedCollectionForField(relationField)
    const relatedId = scalarId(next[relationField])
    if (!relatedCollection || relatedId === null) continue

    try {
      const related = await readRelated(
        relatedCollection,
        relatedId,
        [...new Set(pairs.map((pair) => pair.sourceField))],
      )
      if (!related) continue
      for (const pair of pairs) {
        if (!isEmptyTransferValue(next[pair.targetField])) continue
        const value = related[pair.sourceField]
        if (isEmptyTransferValue(value)) continue
        next[pair.targetField] = value
      }
    } catch {
      // Keep draft when related record cannot be loaded.
    }
  }

  return next
}

export function applyTargetDefaultValues(
  draft: Record<string, unknown>,
  defaultValues: Record<string, unknown> | undefined,
  context: RelatedTransferResolveContext,
): void {
  if (!defaultValues) return
  for (const [field, value] of Object.entries(defaultValues)) {
    if (!(field in draft) || draft[field] === undefined || draft[field] === null) {
      const resolved = resolveRelatedTransferValue(value, context)
      draft[field] = scalarId(resolved) ?? resolved
    }
  }
}

export function applySelectableLookupDefaults(
  draft: Record<string, unknown>,
  currentSettings: RelatedTransferSettings,
  sourceRecord: Record<string, unknown>,
  lookupOptions: Record<string, LookupSelectOption[]>,
  sourcePrimaryKey: string,
): void {
  for (const [field, lookup] of Object.entries(currentSettings.mapping?.lookups ?? {})) {
    if (!lookup.selectable || !lookup.defaultValueField || draft[field] !== undefined) continue
    const resolved = resolveRelatedTransferValue(`$source.${lookup.defaultValueField}`, {
      sourceRecord,
      sourcePrimaryKey,
    })
    const defaultValue = scalarId(resolved) ?? resolved
    if (
      defaultValue !== undefined &&
      defaultValue !== null &&
      lookupOptions[field]?.some((option) => option.value === defaultValue)
    ) {
      draft[field] = defaultValue
    }
  }
}

export function mergeParentRecord(
  parentRecord: Record<string, unknown>,
  patch: Record<string, unknown>,
): void {
  for (const [key, value] of Object.entries(patch)) {
    const existingKey = resolveRecordKey(parentRecord, key)
    parentRecord[existingKey ?? key] = value
  }
}

export function normalizeParentTokenPaths(
  parentRecord: Record<string, unknown>,
  nestedParentPaths: string[][],
): void {
  for (const parts of nestedParentPaths) {
    const value = readPath(parentRecord, parts.join('.'))
    if (!isMissingFilterTokenValue(value)) {
      setPathValue(parentRecord, parts, value)
    }
  }
}

export function normalizeParentTokenPathsFromDirectRow(
  parentRecord: Record<string, unknown>,
  row: Record<string, unknown>,
  parentFields: FieldDefinition[] | null,
  nestedParentPaths: string[][],
): void {
  for (const parts of nestedParentPaths) {
    if (!isMissingFilterTokenValue(readPath(parentRecord, parts.join('.')))) continue

    const flatField = resolveFlatFieldPath(parentFields, parts)
    const candidates = [
      flatField,
      parts.join('_'),
      parts.join('.'),
    ].filter((field): field is string => Boolean(field))

    for (const candidate of candidates) {
      const rowKey = resolveRecordKey(row, candidate)
      if (!rowKey) continue

      const value = row[rowKey]
      if (!isMissingFilterTokenValue(value)) {
        setPathValue(parentRecord, parts, value)
        break
      }
    }
  }
}

export function isMissingFilterTokenValue(value: unknown): boolean {
  return value === undefined || value === null || value === ''
}

/**
 * Replace parent M2M token values (junction rows) with related-entity id arrays
 * so filters like Equipment set.equipment = $parent.profile.equipment become `_in`.
 */
export function flattenParentM2MFilterValues(
  parentRecord: Record<string, unknown>,
  parentCollection: string,
  filter: Record<string, unknown> | null | undefined,
  relations: RelationDefinition[],
  fieldsForCollection: (collection: string) => FieldDefinition[] | null | undefined,
): void {
  if (!filter || !parentCollection) return

  for (const token of lookupFilterTokens(filter)) {
    if (!token.startsWith('$parent.')) continue
    const parts = token
      .slice('$parent.'.length)
      .split('.')
      .map((part) => part.trim())
      .filter(Boolean)
    if (parts.length === 0) continue

    let collection = parentCollection
    for (let index = 0; index < parts.length; index += 1) {
      const fieldName = parts[index]!
      const fields = fieldsForCollection(collection) ?? []
      if (isFieldM2M(collection, fieldName, fields, relations)) {
        const junctionField = m2mJunctionFieldName(collection, fieldName, relations)
        const path = parts.slice(0, index + 1)
        const raw = readPath(parentRecord, path.join('.'))
        if (raw === undefined) break
        const ids = m2mValueToOptions(raw, junctionField).map((option) => option.value)
        setPathValue(parentRecord, path, ids)
        break
      }

      let related = relatedCollectionForCollectionField(
        relations,
        collection,
        fieldName,
      )
      if (!related) {
        const strip = (value: string) => {
          const normalized = value.replace(/[_\s-]/g, '').toLowerCase()
          return normalized.endsWith('id') && normalized.length > 2
            ? normalized.slice(0, -2)
            : normalized
        }
        const target = strip(fieldName)
        const loose = relations.find((relation) => {
          if (!keysEqual(relationManyCollection(relation), collection)) return false
          if (String(relation.meta?.kind ?? '').toUpperCase() === 'M2M') return false
          const candidate = strip(relationField(relation))
          return target.length > 0 && candidate === target
        })
        related =
          loose?.related_collection ??
          loose?.meta?.one_collection ??
          ''
      }
      if (!related) break
      collection = related
    }
  }
}

export function unresolvedFilterTokens(
  filter: Record<string, unknown> | null | undefined,
  context: RelatedTransferResolveContext,
): string[] {
  return lookupFilterTokens(filter).filter((token) =>
    isMissingFilterTokenValue(resolveRelatedTransferValue(token, context)),
  )
}

export function filterTokenMissingMessage(
  contextLabel: string,
  tokens: string[],
  context: RelatedTransferResolveContext,
  t: TranslateFn,
): string {
  return t(
    'relatedTransfer.filterTokenMissing',
    '{context}: "{token}" is empty on this record, so no source items can be loaded. Set that value on the parent (e.g. Patient → Group), or change Source filter to a field that has a value (e.g. Facility → Price Group). Parent keys: {keys}.',
    {
      context: contextLabel,
      token: tokens.join(', '),
      keys: Object.keys(context.parentRecord ?? {}).join(', ') || '-',
    },
  )
}

export function assertFilterTokensResolved(
  contextLabel: string,
  filter: Record<string, unknown> | null | undefined,
  context: RelatedTransferResolveContext,
  t: TranslateFn,
): void {
  const unresolved = unresolvedFilterTokens(filter, context)
  if (unresolved.length > 0) {
    throw new Error(filterTokenMissingMessage(contextLabel, unresolved, context, t))
  }
}

/** @deprecated Prefer {@link assertFilterTokensResolved}. */
export function assertLookupTokensResolved(
  targetField: string,
  filter: Record<string, unknown> | null | undefined,
  context: RelatedTransferResolveContext,
  t: TranslateFn,
): void {
  assertFilterTokensResolved(
    t('relatedTransfer.lookupMappingContext', 'Lookup mapping for "{field}"', { field: targetField }),
    filter,
    context,
    t,
  )
}

export function isLookupSourceColumn(field: string): boolean {
  return field.startsWith(LOOKUP_SOURCE_COLUMN_PREFIX)
}

export function lookupSourceTargetField(field: string): string {
  return field.replace(LOOKUP_SOURCE_COLUMN_PREFIX, '')
}

export function defaultValueSourceFields(currentSettings: RelatedTransferSettings): string[] {
  const fields: string[] = []
  for (const value of Object.values(currentSettings.target.defaultValues ?? {})) {
    if (typeof value === 'string') {
      const match = /^\$source\.([A-Za-z0-9_.]+)$/.exec(value.trim())
      if (match?.[1]) fields.push(match[1])
    }
  }
  return fields
}

export function lookupSourceFields(
  lookups: Record<string, { filter?: Record<string, unknown> | null; defaultValueField?: string }>,
): string[] {
  const fields = new Set<string>()

  for (const lookup of Object.values(lookups)) {
    collectSourceTokenFields(lookup.filter, fields)
    if (lookup.defaultValueField) {
      fields.add(lookup.defaultValueField.split('.')[0])
    }
  }

  return Array.from(fields)
}

export function targetValue(row: Record<string, unknown> | undefined, field: string): unknown {
  if (!row) return undefined
  const key = resolveRecordKey(row, field)
  return key ? row[key] : undefined
}

export function duplicateValue(
  row: Record<string, unknown> | undefined,
  duplicateKey: string,
): string | number | null {
  if (!row) return null
  return scalarId(row[duplicateKey])
}

export function sourceValue(
  row: Record<string, unknown> | undefined,
  field: string,
): string | number | null {
  if (!row) return null
  return scalarId(row[field])
}

export function parentTokenHeaderLabel(token: string, humanizeFieldName: (field: string) => string): string {
  return humanizeFieldName(token.replace(/^\$parent\./, '').replace(/\./g, ' '))
}
