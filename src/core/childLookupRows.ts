import type {
  FieldDefinition,
  LayoutFieldChildLookup,
} from '@/interfaces'
import {
  childLookupFilterTokensUnresolved,
  resolveChildLookupExtraFilter,
  resolveChildLookupFilterContext,
} from '@/core/childLookupParentContext'
import { filterHasEmptyInList } from '@/core/relatedTransferResolver'
import {
  lookupLabelMetadata,
  lookupOptionLabel,
  resolveFieldPath,
} from '@/core/childLookupOptions'
import {
  fetchRelatedCollectionOptionById,
  getCachedCollectionFields,
} from '@/modules/entities/services/collectionSchema'
import { readRelatedTransferItems } from '@/modules/entities/services/relatedTransfer'
import {
  extractRelationFieldId,
  scalarId,
} from '@/modules/entities/utils/recordDisplay'
import { normalizeFilterFieldKeys } from '@/modules/entities/utils/relatedTransferFilters'
import { keysEqual } from '@/core/relationHelpers'
import { getProfilePreviewOverride } from '@/core/profilePreview'

export interface ChildLookupFetchContext {
  entityCollection?: string
  sourceRecord: Record<string, unknown>
  parentCollection?: string
  parentId?: string | number
  parentName?: string
  parentRecord?: Record<string, unknown>
  entityParentField?: string
  sourcePrimaryKey?: string
}

export function resolveChildLookupSourceId(
  sourceRecord: Record<string, unknown>,
  settings: LayoutFieldChildLookup | undefined,
  sourceIdField?: string,
): string | number | null {
  if (sourceIdField) {
    const raw = sourceRecord[sourceIdField]
    if (raw !== undefined && raw !== null && raw !== '') {
      return scalarId(raw) ?? (typeof raw === 'string' || typeof raw === 'number' ? raw : null)
    }
    return scalarId(sourceRecord.id)
  }

  if (!settings?.sourceField) return null
  const raw = sourceRecord[settings.sourceField]
  if (raw === undefined || raw === null || raw === '') return null
  return scalarId(raw) ?? (typeof raw === 'string' || typeof raw === 'number' ? raw : null)
}

export async function loadChildLookupDefaultValue(
  lookup: LayoutFieldChildLookup,
  source: string | number,
  sourceCollection: string,
): Promise<unknown> {
  if (!sourceCollection || !lookup.defaultValueField) return undefined
  try {
    const fields = await getCachedCollectionFields(sourceCollection)
    const defaultValueField = resolveFieldPath(fields, lookup.defaultValueField)
    const rows = await readRelatedTransferItems(
      sourceCollection,
      {
        limit: 1,
        fields: [defaultValueField] as never,
        filter: {
          id: { _eq: source },
        },
      },
    )
    const value = rows[0]?.[defaultValueField]
    return scalarId(value) ?? value
  } catch {
    return undefined
  }
}

export async function fetchChildLookupRows(
  lookup: LayoutFieldChildLookup,
  source: string | number | null,
  context: ChildLookupFetchContext,
): Promise<{
  rows: Record<string, unknown>[]
  valueField: string
}> {
  if (!isChildLookupQueryReady(lookup)) {
    return { rows: [], valueField: '' }
  }

  const filterContext = await resolveChildLookupFilterContext({
    filter: lookup.filter,
    entityCollection: context.entityCollection ?? '',
    sourceRecord: context.sourceRecord,
    parentCollection: context.parentCollection,
    parentId: context.parentId,
    parentName: context.parentName,
    parentRecord: context.parentRecord,
    entityParentField: lookup.parentField,
    sourcePrimaryKey: lookup.sourceField,
  })
  // Dropping unresolved $parent.* clauses would match every Item Price for the
  // source item and pick the first row (often Retail) instead of Account's group.
  if (childLookupFilterTokensUnresolved(lookup.filter, filterContext)) {
    const fields = await collectionFields(lookup.collection)
    const valueField = fields
      ? resolveFieldPath(fields, lookup.valueField)
      : lookup.valueField
    return { rows: [], valueField }
  }
  const extraFilter = resolveChildLookupExtraFilter(lookup.filter, filterContext)

  const fields = await collectionFields(lookup.collection)
  if (!fields) return { rows: [], valueField: '' }

  const valueField = resolveFieldPath(fields, lookup.valueField)
  // Empty M2M parent (e.g. Profile.equipment = []) must match nothing — not every set.
  if (filterHasEmptyInList(extraFilter)) {
    return { rows: [], valueField }
  }
  const sourceFilter = childSourceEqualityFilter(lookup, source, fields)
  const filter = normalizeFilterFieldKeys(
    mergeFilters(sourceFilter, extraFilter),
    fields,
  )
  if (!filter) return { rows: [], valueField: '' }

  const rows = await readRelatedTransferItems(
    lookup.collection,
    {
      limit: -1,
      fields: [valueField] as never,
      filter,
    },
  )

  return { rows, valueField }
}

type PicklistOption = { label: string; value: unknown }

const PICKLIST_CACHE_TTL_MS = 30_000
const picklistOptionsCache = new Map<
  string,
  { expiresAt: number; options: PicklistOption[] }
>()

function picklistCacheKey(
  lookup: LayoutFieldChildLookup,
  source: string | number | null,
  context: ChildLookupFetchContext,
): string {
  return JSON.stringify([
    lookup.collection,
    lookup.childSourceField,
    lookup.valueField,
    lookup.filter ?? null,
    lookup.parentField ?? '',
    source,
    context.entityCollection ?? '',
    context.parentId ?? '',
    context.parentCollection ?? '',
    // Admin Profile override changes $CURRENT_USER.profile.* resolution.
    getProfilePreviewOverride() ?? '',
  ])
}

export async function fetchChildLookupPicklistOptions(
  lookup: LayoutFieldChildLookup,
  source: string | number | null,
  context: ChildLookupFetchContext,
): Promise<PicklistOption[]> {
  if (!isChildLookupQueryReady(lookup)) return []

  const cacheKey = picklistCacheKey(lookup, source, context)
  const cached = picklistOptionsCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.options
  }

  const filterContext = await resolveChildLookupFilterContext({
    filter: lookup.filter,
    entityCollection: context.entityCollection ?? '',
    sourceRecord: context.sourceRecord,
    parentCollection: context.parentCollection,
    parentId: context.parentId,
    parentName: context.parentName,
    parentRecord: context.parentRecord,
    entityParentField: lookup.parentField,
    sourcePrimaryKey: lookup.sourceField,
  })
  if (childLookupFilterTokensUnresolved(lookup.filter, filterContext)) {
    if (import.meta.env.DEV) {
      console.warn('[childLookup] unresolved filter tokens', {
        collection: lookup.collection,
        filter: lookup.filter,
        parentField: lookup.parentField,
        parentRecord: filterContext.parentRecord,
        profilePreview: getProfilePreviewOverride(),
      })
    }
    return []
  }
  const extraFilter = resolveChildLookupExtraFilter(lookup.filter, filterContext)

  const fields = await collectionFields(lookup.collection)
  if (!fields) return []

  const valueField = resolveFieldPath(fields, lookup.valueField)
  if (filterHasEmptyInList(extraFilter)) {
    if (import.meta.env.DEV) {
      console.warn('[childLookup] empty _in filter (Profile equipment?)', {
        collection: lookup.collection,
        extraFilter,
        parentRecord: filterContext.parentRecord,
        profilePreview: getProfilePreviewOverride(),
      })
    }
    return []
  }
  const sourceFilter = childSourceEqualityFilter(lookup, source, fields)
  const labelMetadata = await lookupLabelMetadata(lookup.collection, fields, valueField, collectionFields)
  const filter = normalizeFilterFieldKeys(
    mergeFilters(sourceFilter, extraFilter),
    fields,
  )
  if (!filter) return []

  // Catalog picks driven by $CURRENT_USER / Profile override must not disappear
  // under View-as-role Owner/location ACL on the child collection.
  const sessionCatalogPick =
    lookup.parentField?.trim() === '$CURRENT_USER' ||
    Boolean(getProfilePreviewOverride())
  let rows: Record<string, unknown>[] = []
  try {
    rows = await readRelatedTransferItems(
      lookup.collection,
      {
        limit: -1,
        fields: Array.from(new Set([
          valueField,
          ...labelMetadata.requestFields,
        ].filter(Boolean))) as never,
        filter,
      },
      sessionCatalogPick ? { skipRolePreview: true } : undefined,
    )
  } catch (error) {
    if (import.meta.env.DEV) {
      console.warn('[childLookup] picklist query failed', {
        collection: lookup.collection,
        filter,
        error,
      })
    }
    return []
  }

  const options = (
    await Promise.all(
      rows.map(async (row): Promise<PicklistOption | null> => {
        const value = scalarId(row[valueField]) ?? row[valueField]
        if (value === undefined || value === null || value === '') return null
        // PK / whole-row picklist: resolve via entity Display Template so M2O
        // tokens (e.g. Opportunity item {{item}}) become related labels.
        if (
          (typeof value === 'string' || typeof value === 'number') &&
          (keysEqual(valueField, 'id') ||
            Boolean(fields.find((field) => keysEqual(field.field, valueField))?.schema
              ?.is_primary_key))
        ) {
          const option = await fetchRelatedCollectionOptionById(
            lookup.collection,
            value,
            labelMetadata.template,
          )
          if (option?.label && option.label !== String(value)) {
            return { value, label: option.label }
          }
        }
        return {
          value,
          label: lookupOptionLabel(row, labelMetadata, value),
        }
      }),
    )
  ).filter((option): option is PicklistOption => option != null)

  // Do not cache empty results — unresolved parent/M2M often recovers on retry
  // (session user / junction expand), and a 30s empty cache looks like a bug.
  if (options.length > 0) {
    picklistOptionsCache.set(cacheKey, {
      expiresAt: Date.now() + PICKLIST_CACHE_TTL_MS,
      options,
    })
  }
  return options
}

/** Load a single picklist option by saved value (keeps edit forms showing current selection). */
export async function fetchChildLookupOptionByValue(
  lookup: LayoutFieldChildLookup,
  value: string | number,
): Promise<PicklistOption | null> {
  if (!lookup.collection?.trim() || !lookup.valueField?.trim()) return null

  const fields = await collectionFields(lookup.collection)
  if (!fields) return null

  const valueField = resolveFieldPath(fields, lookup.valueField)
  const labelMetadata = await lookupLabelMetadata(
    lookup.collection,
    fields,
    valueField,
    collectionFields,
  )
  try {
    const rows = await readRelatedTransferItems(lookup.collection, {
      limit: 1,
      fields: Array.from(
        new Set([valueField, ...labelMetadata.requestFields].filter(Boolean)),
      ) as never,
      filter: {
        [valueField]: { _eq: value },
      },
    })
    const row = rows[0]
    if (!row) return null
    const resolved = scalarId(row[valueField]) ?? row[valueField]
    if (resolved === undefined || resolved === null || resolved === '') return null
    if (
      (typeof resolved === 'string' || typeof resolved === 'number') &&
      (keysEqual(valueField, 'id') ||
        Boolean(fields.find((field) => keysEqual(field.field, valueField))?.schema
          ?.is_primary_key))
    ) {
      const option = await fetchRelatedCollectionOptionById(
        lookup.collection,
        resolved,
        labelMetadata.template,
      )
      if (option?.label && option.label !== String(resolved)) {
        return { value: resolved, label: option.label }
      }
    }
    return {
      value: resolved,
      label: lookupOptionLabel(row, labelMetadata, resolved),
    }
  } catch {
    return null
  }
}

export function childLookupOptionMatchesValue(
  optionValue: unknown,
  currentValue: unknown,
): boolean {
  const left = extractRelationFieldId(optionValue) ?? scalarId(optionValue)
  const right = extractRelationFieldId(currentValue) ?? scalarId(currentValue)
  if (left === null || right === null) return false
  return String(left) === String(right)
}

export async function resolveChildLookupScalarValue(
  lookup: LayoutFieldChildLookup,
  source: string | number | null,
  context: ChildLookupFetchContext & { sourceCollection?: string },
): Promise<unknown> {
  const { rows, valueField } = await fetchChildLookupRows(lookup, source, context)
  if (rows.length === 1 && valueField) {
    return scalarId(rows[0][valueField]) ?? rows[0][valueField]
  }

  if (
    source !== null &&
    context.sourceCollection &&
    lookup.defaultValueField
  ) {
    const defaultValue = await loadChildLookupDefaultValue(
      lookup,
      source,
      context.sourceCollection,
    )
    if (defaultValue !== undefined) return defaultValue
  }

  if (rows.length > 0 && valueField) {
    return scalarId(rows[0][valueField]) ?? rows[0][valueField]
  }

  return undefined
}

/** True when lookup-query settings are complete enough to run a list query. */
export function isChildLookupQueryReady(lookup: LayoutFieldChildLookup): boolean {
  if (!lookup.collection?.trim() || !lookup.valueField?.trim()) return false
  if (lookup.childSourceField?.trim()) return true
  const filter = lookup.filter
  return Boolean(filter && typeof filter === 'object' && Object.keys(filter).length > 0)
}

function childSourceEqualityFilter(
  lookup: LayoutFieldChildLookup,
  source: string | number | null,
  fields?: FieldDefinition[] | null,
): Record<string, unknown> | null {
  const childSourceField = lookup.childSourceField?.trim()
  if (!childSourceField || source === null) return null
  const resolved = resolveFieldPath(fields ?? null, childSourceField)
  return { [resolved]: { _eq: source } }
}

function mergeFilters(
  first: Record<string, unknown> | null,
  second: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (first && second) return { _and: [first, second] }
  return first ?? second
}

async function collectionFields(collection: string): Promise<FieldDefinition[] | null> {
  try {
    return await getCachedCollectionFields(collection)
  } catch {
    return null
  }
}
