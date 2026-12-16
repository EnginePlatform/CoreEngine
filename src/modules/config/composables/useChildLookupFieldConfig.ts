import { computed, ref, watch, type Ref } from 'vue'
import type { FieldDefinition, LayoutFieldChildLookup, RelationDefinition } from '@/interfaces'
import {
  filterFromPairs,
  filterPairsFromFilter,
  type FilterPair,
} from '@/core/relatedTransferFilterPairs'
import {
  keysEqual,
  listChildLookupBridgeCollections,
  relatedCollectionForCollectionField,
  relationField,
  relationManyCollection,
  relationRelatedCollection,
} from '@/core/relationHelpers'
import { nestedFieldOptions } from '@/core/fieldOptions'
import { useTranslation } from '@/core/translation'
import {
  getCachedCollectionFields,
  getCachedRelations,
  listUserCollections,
} from '@/modules/entities/services/collectionSchema'
import {
  findRelationForField,
  normalizeSpecial,
} from '@/modules/entities/utils/fieldMapper'
import { humanizeFieldName } from '@/modules/entities/utils/recordDisplay'
import { isFieldM2O } from '@/modules/entities/utils/relatedTransferSchema'

const AUDIT_SOURCE_FIELDS = new Set(['user_created', 'user_updated', 'owner_id'])
/** Synthetic Parent collection for session / View-as-role actor filters. */
export const CHILD_LOOKUP_CURRENT_USER_PARENT = '$CURRENT_USER'
const USERS_COLLECTION = 'users'
const EXCLUDED_DEFAULT_SPECIAL = new Set([
  'address',
  'files',
  'file',
  'm2m',
  'o2m',
  'm2a',
  'json-list',
  'json-sensitivity',
])
import {
  loadChildLookupFieldSettings,
  saveChildLookupFieldSetting,
} from '@/modules/config/services/layoutSettings'

type FieldOption = { label: string; value: string }
type ParentRelationOption = { label: string; field: string; collection: string }

function emptySettings(sourceField = ''): LayoutFieldChildLookup {
  return {
    collection: '',
    sourceField,
    childSourceField: '',
    valueField: '',
    defaultValueField: '',
    parentField: '',
    filter: null,
  }
}

/**
 * Field-config editor state for Child value lookup (entity-global, not layout-scoped).
 */
export function useChildLookupFieldConfig(options: {
  collection: Ref<string> | (() => string)
  fieldApiName: Ref<string> | (() => string)
  fieldLabel: Ref<string> | (() => string)
  relatedEntity: Ref<string | null> | (() => string | null)
  isM2O: Ref<boolean> | (() => boolean)
}) {
  const { t } = useTranslation()

  const collectionOf = () =>
    typeof options.collection === 'function' ? options.collection() : options.collection.value
  const fieldApiNameOf = () =>
    typeof options.fieldApiName === 'function' ? options.fieldApiName() : options.fieldApiName.value
  const fieldLabelOf = () =>
    typeof options.fieldLabel === 'function' ? options.fieldLabel() : options.fieldLabel.value
  const relatedEntityOf = () =>
    typeof options.relatedEntity === 'function' ? options.relatedEntity() : options.relatedEntity.value
  const isM2OOf = () =>
    typeof options.isM2O === 'function' ? options.isM2O() : options.isM2O.value

  const enabled = ref(false)
  const dialogVisible = ref(false)
  const draft = ref<LayoutFieldChildLookup>(emptySettings())
  const filterPairDrafts = ref<FilterPair[] | null>(null)

  const entityFields = ref<FieldDefinition[]>([])
  const relationDefinitions = ref<RelationDefinition[]>([])
  const collectionOptions = ref<FieldOption[]>([])
  const childFields = ref<FieldDefinition[]>([])
  const sourceFields = ref<FieldDefinition[]>([])
  const parentFields = ref<FieldDefinition[]>([])
  const parentNestedFieldsByCollection = ref<Record<string, FieldDefinition[]>>({})
  const currentUserFields = ref<FieldDefinition[]>([])
  const currentUserNestedFieldsByCollection = ref<Record<string, FieldDefinition[]>>({})
  const childFieldsLoading = ref(false)
  const sourceFieldsLoading = ref(false)
  const parentFieldsLoading = ref(false)
  const currentUserFieldsLoading = ref(false)

  const sourceFieldOptions = computed<FieldOption[]>(() => {
    const self = fieldApiNameOf()
    return entityFields.value
      .filter((field) => {
        if (field.field === self) return false
        return isFieldM2O(
          collectionOf(),
          field.field,
          entityFields.value,
          relationDefinitions.value,
        )
      })
      .map((field) => ({
        label: field.meta?.note?.trim() || humanizeFieldName(field.field),
        value: field.field,
      }))
  })

  const sourceField = computed(
    () => draft.value.sourceField || sourceFieldOptions.value[0]?.value || '',
  )

  const sourceCollection = computed(() => {
    const name = sourceField.value
    if (!name) return ''
    const definition = entityFields.value.find((field) => field.field === name)
    if (!definition) return ''
    const relation = findRelationForField(definition, relationDefinitions.value)
    return relation ? relationRelatedCollection(relation) : ''
  })

  function bridgeCollectionOptions(
    source: string,
    valueCollection: string,
  ): FieldOption[] {
    if (!source) return []
    const hits = listChildLookupBridgeCollections(
      relationDefinitions.value,
      collectionOptions.value.map((collection) => collection.value),
      {
        currentCollection: collectionOf(),
        sourceCollection: source,
        valueCollection,
      },
    )
    return hits.map((hit) => {
      const base =
        collectionOptions.value.find((collection) =>
          keysEqual(collection.value, hit.collection),
        ) ?? {
          label: humanizeFieldName(hit.collection),
          value: hit.collection,
        }
      if (!hit.viaRelatedCollection) return base
      const viaLabel = humanizeFieldName(hit.viaRelatedCollection)
      return {
        value: base.value,
        label: `${base.label} (${t('formBuilder.childLookupVia', 'via')} ${viaLabel})`,
      }
    })
  }

  const filteredCollectionOptions = computed(() => {
    const source = sourceCollection.value
    const valueCollection = relatedEntityOf() ?? ''
    const bridgeOptions = bridgeCollectionOptions(source, valueCollection)

    // M2O picklists may query the related entity directly and filter via Lookup filter
    // (e.g. variant where variant_type = $parent.variant_type).
    if (isM2OOf() && valueCollection) {
      const relatedOption =
        collectionOptions.value.find((collection) =>
          keysEqual(collection.value, valueCollection),
        ) ?? {
          label: humanizeFieldName(valueCollection),
          value: valueCollection,
        }
      return [relatedOption, ...bridgeOptions]
    }

    // Scalar fields may query the source M2O target directly (e.g. Message.email
    // from Contact via Message.contact), same pattern as Price → Item Price when a
    // bridge exists — fall back to the source object itself when the value lives there.
    if (source) {
      const sourceOption =
        collectionOptions.value.find((collection) => keysEqual(collection.value, source)) ?? {
          label: humanizeFieldName(source),
          value: source,
        }
      return [sourceOption, ...bridgeOptions]
    }

    return bridgeOptions
  })

  const childFieldOptions = computed<FieldOption[]>(() =>
    childFields.value
      .filter((field) => field.type !== 'alias')
      .map((field) => ({
        label: field.meta?.note?.trim() || field.field,
        value: field.field,
      })),
  )

  /**
   * Default value is read from the Source field's related record
   * (`loadChildLookupDefaultValue`). For M2O picklists only offer source fields
   * that point at the same related entity (e.g. Opportunity item.item → Item) —
   * never Address / Phone / other unrelated user columns.
   */
  const defaultFieldOptions = computed<FieldOption[]>(() => {
    const none = {
      label: t('formBuilder.noDefaultValue', 'No default value'),
      value: '',
    }
    const sourceColl = sourceCollection.value
    const valueCollection = relatedEntityOf()?.trim() || ''

    const toOption = (field: FieldDefinition): FieldOption => ({
      label: field.meta?.note?.trim() || humanizeFieldName(field.field),
      value: field.field,
    })

    const usable = sourceFields.value.filter((field) => {
      if (field.type === 'alias') return false
      const special = normalizeSpecial(field.meta?.special)
      return !special.some((entry) => EXCLUDED_DEFAULT_SPECIAL.has(entry))
    })

    if (isM2OOf() && valueCollection && sourceColl) {
      const matching = usable.filter((field) => {
        const related =
          relatedCollectionForCollectionField(
            relationDefinitions.value,
            sourceColl,
            field.field,
          ) || String(field.schema?.foreign_key_table || '').trim()
        return Boolean(related && keysEqual(related, valueCollection))
      })
      return [none, ...matching.map(toOption)]
    }

    // Scalar fallback: keep simple scalars / M2Os only.
    const scalars = usable.filter((field) => {
      const special = normalizeSpecial(field.meta?.special)
      if (special.includes('m2o')) return true
      const type = String(field.type || '').toLowerCase()
      return [
        'string',
        'text',
        'uuid',
        'integer',
        'biginteger',
        'float',
        'decimal',
        'boolean',
        'date',
        'timestamp',
        'time',
      ].includes(type)
    })
    return [none, ...scalars.map(toOption)]
  })

  const parentRelationOptions = computed<ParentRelationOption[]>(() => {
    const relations = relationDefinitions.value
      .filter(
        (relation) =>
          keysEqual(relationManyCollection(relation), collectionOf()) &&
          Boolean(relationRelatedCollection(relation)),
      )
      .map((relation) => ({
        label: `${humanizeFieldName(relationField(relation))} (${relationRelatedCollection(relation)})`,
        field: relationField(relation),
        collection: relationRelatedCollection(relation),
      }))
    return [
      {
        label: t(
          'formBuilder.childLookupParentCurrentUser',
          'Current user ($CURRENT_USER)',
        ),
        field: CHILD_LOOKUP_CURRENT_USER_PARENT,
        collection: USERS_COLLECTION,
      },
      ...relations,
    ]
  })

  const parentRelationField = computed(() => {
    const configured = draft.value.parentField
    if (!configured) return ''
    return (
      parentRelationOptions.value.find((item) => item.field === configured)?.field ?? configured
    )
  })

  const parentCollection = computed(() => {
    if (parentRelationField.value === CHILD_LOOKUP_CURRENT_USER_PARENT) {
      return USERS_COLLECTION
    }
    const relation = parentRelationOptions.value.find(
      (item) => item.field === parentRelationField.value,
    )
    return relation?.collection ?? ''
  })

  const showParentCollectionSelector = computed(() => parentRelationOptions.value.length > 0)
  const isPicklist = computed(() => isM2OOf())

  const defaultMode = computed<'sourceField' | 'lookupQuery'>(() => {
    if (isPicklist.value) return 'lookupQuery'
    return draft.value.collection ? 'lookupQuery' : 'sourceField'
  })

  const defaultModeOptions = computed(() => [
    {
      label: t('formBuilder.childLookupDefaultFromSource', 'From source field'),
      value: 'sourceField' as const,
    },
    {
      label: t('formBuilder.childLookupDefaultFromLookup', 'From lookup query'),
      value: 'lookupQuery' as const,
    },
  ])

  const sourceTokenFieldOptions = computed<FieldOption[]>(() => {
    const self = fieldApiNameOf()
    return entityFields.value
      .filter((field) => field.field !== self && field.type !== 'alias')
      .map((field) => ({
        label: field.meta?.note?.trim() || humanizeFieldName(field.field),
        value: field.field,
      }))
  })

  const parentFilterFieldOptions = computed(() =>
    nestedFieldOptions(
      parentFields.value,
      parentNestedFieldsByCollection.value,
      (field) =>
        relatedCollectionForCollectionField(
          relationDefinitions.value,
          parentCollection.value,
          field.field,
        ) ||
        field.schema?.foreign_key_table ||
        '',
    ),
  )

  const currentUserFilterFieldOptions = computed(() => {
    const nested = nestedFieldOptions(
      currentUserFields.value,
      currentUserNestedFieldsByCollection.value,
      (field) =>
        relatedCollectionForCollectionField(
          relationDefinitions.value,
          'users',
          field.field,
        ) ||
        field.schema?.foreign_key_table ||
        '',
    )
    const hasId = nested.some((option) => option.value === 'id')
    return hasId
      ? nested
      : [
          {
            label: t('formBuilder.childLookupCurrentUserId', 'Id'),
            value: 'id',
          },
          ...nested,
        ]
  })

  const filterPairs = computed<FilterPair[]>(() => {
    if (filterPairDrafts.value !== null) return filterPairDrafts.value
    return filterPairsFromFilter(draft.value.filter ?? null)
  })

  const settingsSummary = computed(() => {
    if (!enabled.value) return ''
    const settings = draft.value
    const parts: string[] = []
    if (settings.sourceField) {
      parts.push(
        t('formBuilder.childLookupSummarySource', 'Source: {field}', {
          field: settings.sourceField,
        }),
      )
    }
    if ((isPicklist.value || defaultMode.value === 'lookupQuery') && settings.collection) {
      parts.push(settings.collection)
      if (settings.valueField) {
        parts.push(
          t('formBuilder.childLookupSummaryValue', 'Value: {field}', {
            field: settings.valueField,
          }),
        )
      }
      const filterCount = filterPairs.value.filter((pair) => pair.sourceField).length
      if (filterCount > 0) {
        parts.push(
          t('formBuilder.childLookupSummaryFilters', '{count} filters', {
            count: filterCount,
          }),
        )
      }
    } else if (settings.defaultValueField) {
      parts.push(
        t('formBuilder.childLookupSummaryDefault', 'Default: {field}', {
          field: settings.defaultValueField,
        }),
      )
    }
    return parts.join(' · ')
  })

  function preferredSourceField(): string {
    const options = sourceFieldOptions.value
    if (!options.length) return ''
    const valueCollection = relatedEntityOf()?.trim() || ''
    if (valueCollection) {
      for (const option of options) {
        const definition = entityFields.value.find((field) =>
          keysEqual(field.field, option.value),
        )
        const relation = definition
          ? findRelationForField(definition, relationDefinitions.value)
          : undefined
        const sourceColl = relation ? relationRelatedCollection(relation) : ''
        if (!sourceColl) continue
        const bridgesToValue = relationDefinitions.value.some(
          (item) =>
            keysEqual(relationManyCollection(item), sourceColl) &&
            keysEqual(relationRelatedCollection(item), valueCollection),
        )
        if (bridgesToValue) return option.value
      }
    }
    const nonAudit = options.find((option) => !AUDIT_SOURCE_FIELDS.has(option.value))
    return nonAudit?.value ?? options[0]?.value ?? ''
  }

  async function loadEntityContext(): Promise<void> {
    const collection = collectionOf()
    if (!collection) {
      entityFields.value = []
      relationDefinitions.value = []
      collectionOptions.value = []
      return
    }
    try {
      const [fields, relations, collections] = await Promise.all([
        getCachedCollectionFields(collection),
        getCachedRelations(),
        listUserCollections(),
      ])
      entityFields.value = fields
      relationDefinitions.value = relations as RelationDefinition[]
      collectionOptions.value = collections
    } catch {
      entityFields.value = []
      relationDefinitions.value = []
      collectionOptions.value = []
    }
  }

  async function loadChildFields(): Promise<void> {
    const collection = draft.value.collection
    if (!collection) {
      childFields.value = []
      return
    }
    childFieldsLoading.value = true
    try {
      childFields.value = await getCachedCollectionFields(collection)
    } catch {
      childFields.value = []
    } finally {
      childFieldsLoading.value = false
    }
  }

  async function loadSourceFields(): Promise<void> {
    const collection = sourceCollection.value
    if (!collection) {
      sourceFields.value = []
      return
    }
    sourceFieldsLoading.value = true
    try {
      sourceFields.value = await getCachedCollectionFields(collection)
    } catch {
      sourceFields.value = []
    } finally {
      sourceFieldsLoading.value = false
    }
  }

  async function loadParentFields(): Promise<void> {
    const collection = parentCollection.value
    if (!collection) {
      parentFields.value = []
      parentNestedFieldsByCollection.value = {}
      return
    }
    parentFieldsLoading.value = true
    try {
      parentFields.value = await getCachedCollectionFields(collection)
      const relationFields = parentFields.value
        .map((field) =>
          relatedCollectionForCollectionField(
            relationDefinitions.value,
            collection,
            field.field,
          ),
        )
        .filter((related): related is string => Boolean(related))
      const nestedEntries = await Promise.all(
        Array.from(new Set(relationFields)).map(
          async (relatedCollection) =>
            [relatedCollection, await getCachedCollectionFields(relatedCollection)] as const,
        ),
      )
      parentNestedFieldsByCollection.value = Object.fromEntries(nestedEntries)
    } catch {
      parentFields.value = []
      parentNestedFieldsByCollection.value = {}
    } finally {
      parentFieldsLoading.value = false
    }
  }

  async function loadCurrentUserFields(): Promise<void> {
    currentUserFieldsLoading.value = true
    try {
      currentUserFields.value = await getCachedCollectionFields('users')
      const relationFields = currentUserFields.value
        .map((field) =>
          relatedCollectionForCollectionField(
            relationDefinitions.value,
            'users',
            field.field,
          ),
        )
        .filter((related): related is string => Boolean(related))
      const nestedEntries = await Promise.all(
        Array.from(new Set(relationFields)).map(
          async (relatedCollection) =>
            [relatedCollection, await getCachedCollectionFields(relatedCollection)] as const,
        ),
      )
      currentUserNestedFieldsByCollection.value = Object.fromEntries(nestedEntries)
    } catch {
      currentUserFields.value = []
      currentUserNestedFieldsByCollection.value = {}
    } finally {
      currentUserFieldsLoading.value = false
    }
  }

  async function inferSettings(
    settings: LayoutFieldChildLookup,
  ): Promise<LayoutFieldChildLookup> {
    const valueCollection = relatedEntityOf() ?? ''
    const inferredSourceName =
      settings.sourceField || preferredSourceField() || ''
    if (!settings.collection) {
      return {
        ...settings,
        sourceField: inferredSourceName,
      }
    }

    const relations =
      relationDefinitions.value.length > 0
        ? relationDefinitions.value
        : ((await getCachedRelations()) as RelationDefinition[])

    // Direct related-entity mode: child collection is the M2O target itself.
    if (valueCollection && keysEqual(settings.collection, valueCollection)) {
      const childDefs = await getCachedCollectionFields(settings.collection)
      const primaryKey =
        childDefs.find((field) => field.schema?.is_primary_key)?.field ?? 'id'
      const preferredParent =
        settings.parentField ||
        (inferredSourceName &&
        parentRelationOptions.value.some(
          (item) =>
            item.field === inferredSourceName &&
            item.field !== CHILD_LOOKUP_CURRENT_USER_PARENT,
        )
          ? inferredSourceName
          : parentRelationOptions.value.find(
              (item) => item.field !== CHILD_LOOKUP_CURRENT_USER_PARENT,
            )?.field ?? '')
      return {
        ...settings,
        sourceField: inferredSourceName || settings.sourceField,
        childSourceField: '',
        valueField: settings.valueField || primaryKey,
        parentField: preferredParent,
      }
    }

    const sourceDef = entityFields.value.find((field) => field.field === inferredSourceName)
    const sourceRel = sourceDef
      ? findRelationForField(sourceDef, relations)
      : undefined
    const sourceColl = sourceRel ? relationRelatedCollection(sourceRel) : ''

    // Direct source-object mode: scalar field looks up a value on the source M2O
    // target itself (e.g. Contact.email via Message.contact).
    if (sourceColl && keysEqual(settings.collection, sourceColl)) {
      const childDefs = await getCachedCollectionFields(settings.collection)
      const primaryKey =
        childDefs.find((field) => field.schema?.is_primary_key)?.field ?? 'id'
      const targetName = fieldApiNameOf()
      const label = fieldLabelOf()
      const exact = childDefs.find((field) => keysEqual(field.field, targetName))
      const byNote = childDefs.find((field) =>
        keysEqual(field.meta?.note?.trim() || '', label || ''),
      )
      return {
        ...settings,
        sourceField: inferredSourceName || settings.sourceField,
        childSourceField: settings.childSourceField || primaryKey,
        valueField: settings.valueField || exact?.field || byNote?.field || '',
        parentField: settings.parentField || '',
      }
    }

    const childRelations = relations.filter((relation) =>
      keysEqual(relationManyCollection(relation), settings.collection),
    )
    const valueRelation = childRelations.find((relation) =>
      valueCollection
        ? keysEqual(relationRelatedCollection(relation), valueCollection)
        : false,
    )
    const sourceRelation = sourceColl
      ? childRelations.find(
          (relation) =>
            relation !== valueRelation &&
            keysEqual(relationRelatedCollection(relation), sourceColl),
        )
      : childRelations.find((relation) => {
          if (relation === valueRelation) return false
          const related = relationRelatedCollection(relation)
          return sourceFieldOptions.value.some((option) => {
            const def = entityFields.value.find((field) => field.field === option.value)
            if (!def) return false
            const rel = findRelationForField(def, relations)
            return rel ? keysEqual(relationRelatedCollection(rel), related) : false
          })
        })

    const resolvedSourceField = sourceRelation
      ? sourceFieldOptions.value.find((option) => {
          const def = entityFields.value.find((field) => field.field === option.value)
          if (!def) return false
          const rel = findRelationForField(def, relations)
          return rel
            ? keysEqual(
                relationRelatedCollection(rel),
                relationRelatedCollection(sourceRelation),
              )
            : false
        })?.value
      : undefined

    const valueField = valueRelation ? relationField(valueRelation) : settings.valueField
    const defaultValueRelation =
      sourceColl && valueCollection
        ? relations.find(
            (relation) =>
              keysEqual(relationManyCollection(relation), sourceColl) &&
              keysEqual(relationRelatedCollection(relation), valueCollection),
          )
        : undefined

    return {
      ...settings,
      sourceField: resolvedSourceField ?? (inferredSourceName || settings.sourceField),
      childSourceField: sourceRelation
        ? relationField(sourceRelation)
        : settings.childSourceField,
      valueField,
      defaultValueField:
        settings.defaultValueField ||
        (defaultValueRelation ? relationField(defaultValueRelation) : ''),
    }
  }

  async function inferNonM2OSettings(
    settings: LayoutFieldChildLookup,
  ): Promise<LayoutFieldChildLookup> {
    const source = settings.sourceField || preferredSourceField() || ''
    const sourceColl = (() => {
      const def = entityFields.value.find((field) => field.field === source)
      if (!def) return ''
      const rel = findRelationForField(def, relationDefinitions.value)
      return rel ? relationRelatedCollection(rel) : ''
    })()
    const valueCollection = relatedEntityOf() ?? ''
    const bridgeOptions = bridgeCollectionOptions(sourceColl, valueCollection)
    const selectable = [
      ...(sourceColl
        ? [
            collectionOptions.value.find((collection) =>
              keysEqual(collection.value, sourceColl),
            ) ?? { label: humanizeFieldName(sourceColl), value: sourceColl },
          ]
        : []),
      ...bridgeOptions,
    ]
    // Prefer an existing valid choice, then bridge tables (Price → Item Price),
    // then the source M2O target itself (Email → Contact).
    const preferredCollection =
      settings.collection &&
      selectable.some((option) => keysEqual(option.value, settings.collection))
        ? settings.collection
        : bridgeOptions[0]?.value ?? sourceColl ?? ''

    const inferred = await inferSettings({
      ...settings,
      sourceField: source,
      collection: preferredCollection,
      parentField: '',
      filter: null,
    })

    let valueField = inferred.valueField
    if (preferredCollection) {
      const childDefs = await getCachedCollectionFields(preferredCollection)
      const names = new Set(childDefs.map((field) => field.field))
      if (valueField && !names.has(valueField)) valueField = ''
      if (!valueField) {
        const targetName = fieldApiNameOf()
        const label = fieldLabelOf()
        const exact = childDefs.find((field) => keysEqual(field.field, targetName))
        const byNote = childDefs.find((field) =>
          keysEqual(field.meta?.note?.trim() || '', label || ''),
        )
        valueField = exact?.field ?? byNote?.field ?? settings.valueField ?? ''
      }
    }

    return {
      ...inferred,
      valueField,
      parentField: '',
      filter: null,
    }
  }

  async function resetFromStored(): Promise<void> {
    filterPairDrafts.value = null
    dialogVisible.value = false
    await loadEntityContext()
    const fieldName = fieldApiNameOf()
    if (!fieldName) {
      enabled.value = false
      draft.value = emptySettings()
      return
    }
    const loaded = await loadChildLookupFieldSettings(collectionOf(), [fieldName], null)
    const existing = loaded[fieldName] ?? null
    if (existing) {
      enabled.value = true
      draft.value = { ...emptySettings(), ...existing }
      await Promise.all([
        loadChildFields(),
        loadSourceFields(),
        loadParentFields(),
        loadCurrentUserFields(),
      ])
      return
    }
    enabled.value = false
    draft.value = emptySettings(preferredSourceField())
  }

  async function setEnabled(next: boolean): Promise<void> {
    enabled.value = next
    if (!next) {
      draft.value = emptySettings()
      filterPairDrafts.value = null
      dialogVisible.value = false
      return
    }
    const base = emptySettings(preferredSourceField())
    if (isM2OOf()) {
      // Prefer direct related-entity mode so Lookup filter can scope the picklist
      // (e.g. Variants filtered by Item.variant_type) without a bridge table.
      const related = relatedEntityOf() ?? ''
      draft.value = await inferSettings({
        ...base,
        collection: related || base.collection,
      })
    } else {
      draft.value = await inferNonM2OSettings(base)
    }
    await Promise.all([
      loadChildFields(),
      loadSourceFields(),
      loadParentFields(),
      loadCurrentUserFields(),
    ])
  }

  async function updateSettings(patch: Partial<LayoutFieldChildLookup>): Promise<void> {
    draft.value = { ...draft.value, ...patch }
  }

  async function updateSourceField(next: string): Promise<void> {
    const base = { ...draft.value, sourceField: next }
    draft.value = isM2OOf()
      ? await inferSettings(base)
      : await inferNonM2OSettings(base)
    await Promise.all([loadChildFields(), loadSourceFields()])
  }

  async function updateCollection(collection: string): Promise<void> {
    const base = {
      ...draft.value,
      collection,
      childSourceField: '',
      valueField: '',
      defaultValueField: '',
    }
    draft.value = await inferSettings(base)
    filterPairDrafts.value = null
    await loadChildFields()
  }

  async function setDefaultMode(mode: 'sourceField' | 'lookupQuery'): Promise<void> {
    if (isPicklist.value) return
    if (mode === 'sourceField') {
      filterPairDrafts.value = null
      await updateSettings({
        collection: '',
        childSourceField: '',
        valueField: '',
        filter: null,
        parentField: '',
      })
      return
    }
    draft.value = await inferNonM2OSettings({
      ...draft.value,
      collection: draft.value.collection || '',
    })
    filterPairDrafts.value = null
    await loadChildFields()
  }

  function updateParentField(parentField: string): void {
    filterPairDrafts.value = null
    void updateSettings({ parentField })
  }

  function persistFilter(pairs: FilterPair[]): void {
    void updateSettings({ filter: filterFromPairs(pairs) })
  }

  function addFilterPair(): void {
    filterPairDrafts.value = [
      ...filterPairs.value,
      {
        sourceField: '',
        filterField: '',
        operator: '_eq',
        valueKind: 'parent',
        literalValue: '',
      },
    ]
  }

  function updateFilterPair(index: number, patch: Partial<FilterPair>): void {
    const pairs = filterPairs.value.map((pair, pairIndex) =>
      pairIndex === index ? { ...pair, ...patch } : pair,
    )
    filterPairDrafts.value = pairs
    persistFilter(pairs)
  }

  function removeFilterPair(index: number): void {
    const pairs = filterPairs.value.filter((_, pairIndex) => pairIndex !== index)
    filterPairDrafts.value = pairs
    persistFilter(pairs)
  }

  function currentSettings(): LayoutFieldChildLookup {
    return {
      ...draft.value,
      sourceField: draft.value.sourceField || sourceField.value,
      // Prefer live filter-pair drafts so incomplete→complete edits survive Save.
      filter: filterFromPairs(filterPairs.value),
    }
  }

  async function persist(fieldApiName: string): Promise<void> {
    const name = fieldApiName.trim()
    if (!name) return
    if (!enabled.value) {
      await saveChildLookupFieldSetting(collectionOf(), name, null, null)
      return
    }
    await saveChildLookupFieldSetting(collectionOf(), name, currentSettings(), null)
  }

  watch(
    () => draft.value.collection,
    () => {
      void loadChildFields()
    },
  )

  watch(sourceCollection, () => {
    void loadSourceFields()
  })

  // Drop a stale default when Source / related entity changes and the field
  // is no longer a valid default candidate (e.g. users.address after switching).
  watch(defaultFieldOptions, (options) => {
    const current = draft.value.defaultValueField?.trim() || ''
    if (!current) return
    if (options.some((option) => option.value === current)) return
    void updateSettings({ defaultValueField: '' })
  })

  watch(parentCollection, () => {
    void loadParentFields()
  })

  watch(
    () => [parentCollection.value, draft.value.collection] as const,
    ([nextParent, nextCollection], previous) => {
      if (!previous) return
      if (nextParent === previous[0] && nextCollection === previous[1]) return
      // Only reset drafts when parent/child collection actually changes —
      // draft object identity changes on every settings patch and must not wipe in-progress filters.
      filterPairDrafts.value = null
    },
  )

  return {
    enabled,
    dialogVisible,
    draft,
    settingsSummary,
    isPicklist,
    defaultMode,
    defaultModeOptions,
    sourceFieldOptions,
    filteredCollectionOptions,
    childFieldOptions,
    defaultFieldOptions,
    parentRelationOptions,
    parentRelationField,
    showParentCollectionSelector,
    parentFilterFieldOptions,
    currentUserFilterFieldOptions,
    sourceTokenFieldOptions,
    filterPairs,
    childFieldsLoading,
    sourceFieldsLoading,
    parentFieldsLoading,
    currentUserFieldsLoading,
    resetFromStored,
    setEnabled,
    updateSettings,
    updateSourceField,
    updateCollection,
    setDefaultMode,
    updateParentField,
    addFilterPair,
    updateFilterPair,
    removeFilterPair,
    currentSettings,
    persist,
  }
}
