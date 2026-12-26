import type {
  FieldDefinition,
  LayoutFieldMetadata,
  RelationDefinition,
} from '@/interfaces'
import type { PrimeVueComponentType } from '@/interfaces'
import {
  readSettingRecord,
  writeSettingUpsert,
} from '@/core/graphql/settingRecordsBridge'
import { isDataTableField } from '@/core/fieldHelpers'
import {
  fetchTranslatedFieldLabel,
  findParentFkField,
  getCachedCollectionFields,
  getCachedRelations,
} from '@/modules/entities/services/collectionSchema'
import {
  findRelationForField,
  mapFieldTypeToComponent,
} from '@/modules/entities/utils/fieldMapper'
import { USERS_ASSET_COLLECTION } from '@/core/usersField'

/** Skip shared-hub siblings through audit / owner user lookups. */
const EXCLUDED_SHARED_HUB_COLLECTIONS = new Set([
  USERS_ASSET_COLLECTION,
  'app_users',
  'directus_users',
])
const EXCLUDED_SHARED_PARENT_FIELDS = new Set([
  'user_created',
  'user_updated',
  'owner',
  'owner_id',
])
import {
  bestParentRelation,
  parentFkFromRelation,
  relationCollectionName,
} from '@/modules/entities/utils/parentRelation'
import { resolveRecordPageLayoutForCurrentUser } from '@/modules/config/services/recordPageSettings'
import { resolveRecordPageListDetailContent } from '@/modules/config/utils/recordPageRelatedList'

const SETTINGS_GROUP = 'list'
const SETTINGS_SUB_GROUP = 'full'
const EXCLUDED_FILTER_FIELDS_BY_COLLECTION: Record<string, string[]> = {
  recent_record_views: ['record_label'],
}

/** Reserved filter key compiled by the BFF as reverse-child EXISTS. */
export const RELATED_LIST_FILTER_KEY = '_related_list'
/** Related-list existence field: Has records / No records, no child value. */
export const RELATED_LIST_RECORDS_FIELD = '_records'
export const RELATED_LIST_OPERATOR_SOME = '_some'
export const RELATED_LIST_OPERATOR_NONE = '_none'

export type FilterLogic = 'and' | 'or'

/**
 * How the related collection joins to the parent list row.
 * - `reverse`: child FK → parent id (classic related list)
 * - `shared`: both sides M2O the same hub (e.g. WOI.test_id and Equipment Test.test → Test)
 */
export type RelatedListLinkKind = 'reverse' | 'shared'

/** Parent list filter that matches via a related-list / sibling EXISTS. */
export interface ListFilterRelatedListRef {
  /** Related / sibling entity api_name (e.g. equipment_test). */
  collection: string
  /**
   * `reverse`: FK on the child pointing at the parent.
   * `shared`: M2O field on the parent pointing at the shared hub.
   */
  parentField: string
  /**
   * `shared` only: M2O field on the sibling pointing at the same hub
   * (e.g. equipment_test.test).
   */
  relatedField?: string
  linkKind?: RelatedListLinkKind
  /** Shared hub entity when linkKind is `shared` (e.g. test). */
  hubCollection?: string
  /** Layout binding key used to disambiguate multiple FKs. */
  bindingKey?: string
  /** Display label of the related list (e.g. Equipment Test). */
  label?: string
}

export interface ListFilterCondition {
  id: string
  field: string
  operator: string
  value: unknown
  /** Field type used when resolving dynamic values and query formatting. */
  type?: string
  /** Custom display label shown on the list filter bar. Falls back to the field / related-list name. */
  label?: string
  /** When false, condition applies in saved filter but is hidden from list-page value editor. */
  userVisible?: boolean
  /** When true, list shows no rows until this condition has a non-empty value. */
  required?: boolean
  /** Grid column span (1–12) on the list-page filter row layout. Default: 4. */
  fieldWidth?: number
  /**
   * When set, `field` is relative to the related-list child collection
   * (may be dotted for nested M2O, e.g. equipment_test.name).
   */
  relatedList?: ListFilterRelatedListRef
}

/** Related list available as a filter source for a parent object. */
export interface RelatedListFilterOption {
  id: string
  label: string
  relatedCollection: string
  parentField: string
  bindingKey: string
  relatedField?: string
  linkKind?: RelatedListLinkKind
  hubCollection?: string
}

export interface SavedListFilter {
  id: string
  name: string
  logic: FilterLogic
  conditions: ListFilterCondition[]
}

export const ALL_RECORDS_FILTER_ID = '__all_records__'

export const ALL_RECORDS_FILTER: SavedListFilter = {
  id: ALL_RECORDS_FILTER_ID,
  name: 'All records',
  logic: 'and',
  conditions: [],
}

export interface FilterableField {
  field: string
  label: string
  type: string
  component: PrimeVueComponentType
  relatedCollection?: string
  /**
   * Entity that owns this field for runtime metadata lookups.
   * Defaults to the parent / related-list collection; for nested M2O paths
   * (e.g. equipment_test.name) this is the nested related entity.
   */
  schemaCollection?: string
  /** Registry `options.default` when present (drives boolean filter defaults). */
  defaultValue?: unknown
  /** Present when this palette entry comes from a related-list child. */
  relatedList?: ListFilterRelatedListRef
}

interface ListFilterSettingsBody {
  filters?: SavedListFilter[]
}

interface ListFilterSettingRecord {
  id: number | string
  collection: string
  group: string
  name?: string
  sub_group: string
  body?: ListFilterSettingsBody | SavedListFilter[] | string | null
}

type ListFilterSettingInput = SavedListFilter & {
  filter?: Record<string, unknown>
}

export async function loadListFilters(
  collection: string,
): Promise<SavedListFilter[]> {
  const record = await readListFilterSettingRecord(collection)
  if (!record?.body) return []

  const body =
    typeof record.body === 'string'
      ? (JSON.parse(record.body) as ListFilterSettingsBody | SavedListFilter[])
      : record.body

  const filters = Array.isArray(body) ? body : (body.filters ?? [])
  return filters.map(normalizeSavedListFilter)
}

export async function saveListFilters(
  collection: string,
  filters: SavedListFilter[],
): Promise<void> {
  const body = {
    filters: filters.map(normalizeSavedListFilter),
  }
  const existing = await readListFilterSettingRecord(collection)

  await writeSettingUpsert({
    settingId: existing ? String(existing.id) : null,
    entityApiName: collection,
    groupKey: SETTINGS_GROUP,
    subGroup: SETTINGS_SUB_GROUP,
    name: collection,
    body: body as unknown as Record<string, unknown>,
  })
}

export function isFilterableSchemaField(
  collection: string,
  field: FieldDefinition,
  relations: RelationDefinition[],
): boolean {
  if (!field.field) return false
  if (field.meta?.hidden) return false
  if (field.type === 'alias') return false
  if (isExcludedFilterField(collection, field.field)) return false
  if (['user_updated', 'date_updated'].includes(field.field)) return false
  const relation = findRelationForField(field, relations)
  return Boolean(mapFieldTypeToComponent(field, relation))
}

export async function listFilterableFields(
  collection: string,
): Promise<FilterableField[]> {
  const [fieldsRaw, relationsRaw] = await Promise.all([
    getCachedCollectionFields(collection),
    getCachedRelations(),
  ])
  const fields = fieldsRaw as unknown as FieldDefinition[]
  const relations = relationsRaw as unknown as RelationDefinition[]

  const filterableFields = fields
    .map((field) => {
      const relation = findRelationForField(field, relations)
      return {
        field,
        relation,
        component: mapFieldTypeToComponent(field, relation),
      }
    })
    .filter(({ field, component }) => {
      if (!component) return false
      return isFilterableSchemaField(collection, field, relations)
    })
    .map(({ field, relation, component }) => {
      const options = field.meta?.options
      const hasDefault =
        options != null &&
        typeof options === 'object' &&
        Object.prototype.hasOwnProperty.call(options, 'default')
      return {
        field: field.field,
        label: field.meta?.note?.trim() || humanizeFieldName(field.field),
        type: field.type,
        component: component as PrimeVueComponentType,
        relatedCollection:
          component === 'AutoComplete' && relation?.related_collection
            ? relation.related_collection
            : undefined,
        ...(hasDefault ? { defaultValue: (options as { default: unknown }).default } : {}),
      }
    })

  const translatedFields = await Promise.all(
    filterableFields.map(async (field) => ({
      ...field,
      label: await fetchTranslatedFieldLabel(collection, field.field, field.label),
    })),
  )

  return translatedFields.sort((a, b) => a.label.localeCompare(b.label))
}

export function resolveFilterableFieldPathFromCollections(
  path: string,
  rootCollection: string,
  fieldsByCollection: Record<string, FilterableField[]>,
  relatedList?: ListFilterRelatedListRef,
): FilterableField | undefined {
  const parts = path.split('.').map((part) => part.trim()).filter(Boolean)
  if (!parts.length || !rootCollection.trim()) return undefined

  let owning = rootCollection.trim()
  const labels: string[] = []
  let leaf: FilterableField | undefined

  for (let index = 0; index < parts.length; index += 1) {
    const fields =
      fieldsByCollection[owning]
      ?? fieldsByCollection[owning.toLowerCase()]
      ?? []
    const match = fields.find((item) => item.field === parts[index])
    if (!match) return undefined
    labels.push(match.label)
    leaf = match
    if (index < parts.length - 1) {
      const next = match.relatedCollection?.trim()
      if (!next) return undefined
      owning = next
    }
  }

  if (!leaf) return undefined
  return {
    ...leaf,
    field: parts.join('.'),
    label: labels.join(' / '),
    schemaCollection: owning,
    ...(relatedList ? { relatedList } : {}),
  }
}

/**
 * Resolve a filter field, including dotted M2O paths such as `destination.name`.
 */
export async function resolveFilterableFieldPath(
  collection: string,
  path: string,
  relatedList?: ListFilterRelatedListRef,
): Promise<FilterableField | undefined> {
  const parts = path.split('.').map((part) => part.trim()).filter(Boolean)
  if (!parts.length) return undefined

  const fieldsByCollection: Record<string, FilterableField[]> = {}
  let owning = collection.trim()
  for (let index = 0; index < parts.length; index += 1) {
    if (!owning) return undefined
    if (!fieldsByCollection[owning]) {
      fieldsByCollection[owning] = await listFilterableFields(owning)
    }
    if (index === parts.length - 1) break
    const match = fieldsByCollection[owning].find((item) => item.field === parts[index])
    const next = match?.relatedCollection?.trim()
    if (!next) return undefined
    owning = next
  }

  return resolveFilterableFieldPathFromCollections(
    parts.join('.'),
    collection,
    fieldsByCollection,
    relatedList,
  )
}

/**
 * Filterable fields for a related-list child, including one hop of nested M2O
 * fields (e.g. Equipment Test → Name as `equipment_test.name`).
 */
export async function listRelatedListFilterableFields(
  relatedCollection: string,
  relatedList: ListFilterRelatedListRef,
): Promise<FilterableField[]> {
  const ownFields = await listFilterableFields(relatedCollection)
  const nested: FilterableField[] = []

  for (const field of ownFields) {
    nested.push({
      ...field,
      schemaCollection: relatedCollection,
      relatedList,
    })
    const m2oCollection = field.relatedCollection?.trim()
    if (!m2oCollection || field.component !== 'AutoComplete') continue

    let nestedFields: FilterableField[] = []
    try {
      nestedFields = await listFilterableFields(m2oCollection)
    } catch {
      continue
    }

    for (const child of nestedFields) {
      // Avoid expanding another AutoComplete hop (depth stays at 1 nested M2O).
      if (child.component === 'AutoComplete') continue
      nested.push({
        field: `${field.field}.${child.field}`,
        label: `${field.label} / ${child.label}`,
        type: child.type,
        component: child.component,
        relatedCollection: child.relatedCollection,
        schemaCollection: m2oCollection,
        ...(child.defaultValue !== undefined
          ? { defaultValue: child.defaultValue }
          : {}),
        relatedList,
      })
    }
  }

  return nested.sort((a, b) => a.label.localeCompare(b.label))
}

/**
 * Related-list filter sources for a parent object:
 * layout DataTables, reverse-M2O children, and shared-M2O siblings
 * (e.g. Equipment Test via the same Test as Work Order Item).
 */
export async function listRelatedListFilterOptions(
  parentCollection: string,
): Promise<RelatedListFilterOption[]> {
  const parent = parentCollection.trim()
  if (!parent) return []

  const [fromLayouts, fromReverse, fromShared] = await Promise.all([
    listRelatedListsFromPageLayout(parent),
    listRelatedListsFromReverseRelations(parent),
    listRelatedListsFromSharedM2O(parent),
  ])

  return mergeRelatedListFilterOptions([
    ...fromLayouts,
    ...fromReverse,
    ...fromShared,
  ])
}

function relatedListOptionKey(option: RelatedListFilterOption): string {
  const kind = option.linkKind ?? 'reverse'
  return [
    kind,
    option.relatedCollection,
    option.parentField,
    option.relatedField ?? '',
    option.bindingKey,
  ].join('|')
}

function mergeRelatedListFilterOptions(
  options: RelatedListFilterOption[],
): RelatedListFilterOption[] {
  const seen = new Set<string>()
  const merged: RelatedListFilterOption[] = []
  for (const option of options) {
    const key = relatedListOptionKey(option)
    if (seen.has(key)) continue
    // Prefer reverse over shared when both exist for the same child collection.
    if (option.linkKind === 'shared') {
      const hasReverse = merged.some(
        (item) =>
          (item.linkKind ?? 'reverse') === 'reverse'
          && item.relatedCollection === option.relatedCollection,
      )
      if (hasReverse) continue
    }
    seen.add(key)
    merged.push(option)
  }
  return merged.sort((a, b) => a.label.localeCompare(b.label))
}

async function listRelatedListsFromPageLayout(
  parentCollection: string,
): Promise<RelatedListFilterOption[]> {
  try {
    const pageLayout = await resolveRecordPageLayoutForCurrentUser(parentCollection)
    if (!pageLayout) return []
    const { fields } = await resolveRecordPageListDetailContent(
      parentCollection,
      pageLayout,
      { respectRelatedListsSource: false },
    )
    return relatedListOptionsFromLayoutFields(parentCollection, fields)
  } catch {
    return []
  }
}

async function relatedListOptionsFromLayoutFields(
  parentCollection: string,
  fields: LayoutFieldMetadata[],
): Promise<RelatedListFilterOption[]> {
  const options: RelatedListFilterOption[] = []
  const seen = new Set<string>()

  for (const field of fields) {
    if (!isDataTableField(field)) continue
    const relatedCollection = field.relatedCollection?.trim()
    if (!relatedCollection) continue

    const bindingKey = field.field?.trim() || relatedCollection
    const parentField =
      (await findParentFkField(relatedCollection, parentCollection, bindingKey))
      ?? (await findParentFkField(relatedCollection, parentCollection, null))
    if (!parentField) continue

    const id = `reverse|${relatedCollection}|${parentField}|${bindingKey}`
    if (seen.has(id)) continue
    seen.add(id)

    options.push({
      id,
      label: field.label?.trim() || humanizeFieldName(relatedCollection),
      relatedCollection,
      parentField,
      bindingKey,
      linkKind: 'reverse',
    })
  }

  return options.sort((a, b) => a.label.localeCompare(b.label))
}

async function listRelatedListsFromReverseRelations(
  parentCollection: string,
): Promise<RelatedListFilterOption[]> {
  const relations = (await getCachedRelations()) as RelationDefinition[]
  const options: RelatedListFilterOption[] = []
  const seen = new Set<string>()

  for (const relation of relations) {
    const childCollection = relationCollectionName(relation)
    const pointsAtParent =
      relation.related_collection === parentCollection ||
      relation.meta?.one_collection === parentCollection
    if (!pointsAtParent || !childCollection || childCollection === parentCollection) {
      continue
    }

    const matched = bestParentRelation(
      relations,
      childCollection,
      parentCollection,
      relation.meta?.one_field || relation.field,
    )
    const parentField = parentFkFromRelation(matched)
    if (!parentField) continue

    const bindingKey =
      matched?.meta?.one_field?.trim() ||
      `${childCollection}_${parentField}`
    const id = `reverse|${childCollection}|${parentField}|${bindingKey}`
    if (seen.has(id)) continue
    seen.add(id)

    options.push({
      id,
      label: humanizeFieldName(childCollection),
      relatedCollection: childCollection,
      parentField,
      bindingKey,
      linkKind: 'reverse',
    })
  }

  return options.sort((a, b) => a.label.localeCompare(b.label))
}

/**
 * Sibling entities that M2O the same hub as the parent
 * (Work Order Item.test_id → Test ← Equipment Test.test).
 */
async function listRelatedListsFromSharedM2O(
  parentCollection: string,
): Promise<RelatedListFilterOption[]> {
  const [fieldsRaw, relationsRaw] = await Promise.all([
    getCachedCollectionFields(parentCollection),
    getCachedRelations(),
  ])
  const fields = fieldsRaw as unknown as FieldDefinition[]
  const relations = relationsRaw as unknown as RelationDefinition[]

  const parentHubs: Array<{ field: string; hub: string; hubLabel: string }> = []
  for (const field of fields) {
    if (field.meta?.hidden || field.type === 'alias') continue
    if (EXCLUDED_SHARED_PARENT_FIELDS.has(field.field)) continue
    const relation = findRelationForField(field, relations)
    const hub = relation?.related_collection?.trim()
    if (!hub || EXCLUDED_SHARED_HUB_COLLECTIONS.has(hub)) continue
    parentHubs.push({
      field: field.field,
      hub,
      hubLabel:
        field.meta?.note?.trim() || humanizeFieldName(hub),
    })
  }

  if (!parentHubs.length) return []

  const options: RelatedListFilterOption[] = []
  const seen = new Set<string>()

  for (const hub of parentHubs) {
    for (const relation of relations) {
      const siblingCollection = relationCollectionName(relation)
      const pointsAtHub =
        relation.related_collection === hub.hub ||
        relation.meta?.one_collection === hub.hub
      if (
        !pointsAtHub
        || !siblingCollection
        || siblingCollection === parentCollection
      ) {
        continue
      }

      const relatedField =
        relation.meta?.many_field?.trim() || relation.field?.trim() || ''
      if (!relatedField) continue

      const id = `shared|${siblingCollection}|${hub.field}|${relatedField}`
      if (seen.has(id)) continue
      seen.add(id)

      const siblingLabel = humanizeFieldName(siblingCollection)
      options.push({
        id,
        label: `${siblingLabel} (via ${hub.hubLabel})`,
        relatedCollection: siblingCollection,
        parentField: hub.field,
        relatedField,
        bindingKey: relatedField,
        linkKind: 'shared',
        hubCollection: hub.hub,
      })
    }
  }

  return options.sort((a, b) => a.label.localeCompare(b.label))
}

export function toListFilterRelatedListRef(
  option: RelatedListFilterOption,
): ListFilterRelatedListRef {
  return {
    collection: option.relatedCollection,
    parentField: option.parentField,
    bindingKey: option.bindingKey,
    label: option.label,
    ...(option.relatedField ? { relatedField: option.relatedField } : {}),
    ...(option.linkKind ? { linkKind: option.linkKind } : {}),
    ...(option.hubCollection ? { hubCollection: option.hubCollection } : {}),
  }
}

async function readListFilterSettingRecord(
  collection: string,
): Promise<ListFilterSettingRecord | null> {
  return readSettingRecord<ListFilterSettingRecord>({
    collection,
    groups: [SETTINGS_GROUP],
    subGroup: SETTINGS_SUB_GROUP,
    limit: 1,
  })
}

function humanizeFieldName(name: string): string {
  return name.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
}

function isExcludedFilterField(collection: string, field: string): boolean {
  return EXCLUDED_FILTER_FIELDS_BY_COLLECTION[collection]?.includes(field) ?? false
}

export function leafFilterFieldName(path: string): string {
  const parts = String(path || '')
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean)
  return parts[parts.length - 1] || String(path || '').trim()
}

export const DEFAULT_FILTER_FIELD_WIDTH = 4

export function normalizeConditionLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

/** Field / related-list name used when a condition has no custom label. */
export function resolveListFilterConditionDefaultLabel(
  condition: {
    field: string
    relatedList?: ListFilterRelatedListRef
  },
  fieldLabel?: string,
): string {
  const relatedLabel = condition.relatedList?.label?.trim()
  if (
    relatedLabel
    && condition.field === RELATED_LIST_RECORDS_FIELD
  ) {
    return relatedLabel
  }
  const base = (fieldLabel ?? '').trim() || condition.field
  return relatedLabel ? `${relatedLabel} / ${base}` : base
}

/** Custom condition label when set; otherwise the field / related-list default. */
export function resolveListFilterConditionLabel(
  condition: {
    field: string
    label?: string
    relatedList?: ListFilterRelatedListRef
  },
  fieldLabel?: string,
): string {
  return (
    normalizeConditionLabel(condition.label)
    ?? resolveListFilterConditionDefaultLabel(condition, fieldLabel)
  )
}

export function normalizeConditionFieldWidth(value: unknown): number | undefined {
  if (typeof value !== 'number' || Number.isNaN(value)) return undefined
  const span = Math.min(12, Math.max(1, Math.round(value)))
  return span === DEFAULT_FILTER_FIELD_WIDTH ? undefined : span
}

export function resolveConditionFieldWidth(value: unknown): number {
  const normalized = normalizeConditionFieldWidth(value)
  if (normalized) return normalized
  if (typeof value === 'number' && !Number.isNaN(value)) {
    return Math.min(12, Math.max(1, Math.round(value)))
  }
  return DEFAULT_FILTER_FIELD_WIDTH
}

export function normalizeListFilterRelatedList(
  value: unknown,
): ListFilterRelatedListRef | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const raw = value as Record<string, unknown>
  const collection = typeof raw.collection === 'string' ? raw.collection.trim() : ''
  const parentField =
    typeof raw.parentField === 'string' ? raw.parentField.trim() : ''
  if (!collection || !parentField) return undefined
  const relatedField =
    typeof raw.relatedField === 'string' ? raw.relatedField.trim() : ''
  const linkKind =
    raw.linkKind === 'shared' || raw.linkKind === 'reverse'
      ? raw.linkKind
      : relatedField
        ? 'shared'
        : undefined
  const hubCollection =
    typeof raw.hubCollection === 'string' ? raw.hubCollection.trim() : ''
  return {
    collection,
    parentField,
    ...(relatedField ? { relatedField } : {}),
    ...(linkKind ? { linkKind } : {}),
    ...(hubCollection ? { hubCollection } : {}),
    ...(typeof raw.bindingKey === 'string' && raw.bindingKey.trim()
      ? { bindingKey: raw.bindingKey.trim() }
      : {}),
    ...(typeof raw.label === 'string' && raw.label.trim()
      ? { label: raw.label.trim() }
      : {}),
  }
}

export function normalizeListFilterCondition(
  condition: ListFilterCondition,
): ListFilterCondition {
  const relatedList = normalizeListFilterRelatedList(condition.relatedList)
  return {
    id: condition.id,
    field: condition.field,
    operator: condition.operator,
    value: condition.value,
    ...(condition.type ? { type: condition.type } : {}),
    ...(normalizeConditionLabel(condition.label)
      ? { label: normalizeConditionLabel(condition.label)! }
      : {}),
    ...(condition.userVisible === false ? { userVisible: false } : {}),
    ...(condition.required === true ? { required: true } : {}),
    ...(normalizeConditionFieldWidth(condition.fieldWidth)
      ? { fieldWidth: normalizeConditionFieldWidth(condition.fieldWidth)! }
      : {}),
    ...(relatedList ? { relatedList } : {}),
  }
}

function normalizeSavedListFilter(
  filter: ListFilterSettingInput,
): SavedListFilter {
  return {
    id: filter.id,
    name: filter.name,
    logic: filter.logic,
    conditions: filter.conditions.map(normalizeListFilterCondition),
  }
}
