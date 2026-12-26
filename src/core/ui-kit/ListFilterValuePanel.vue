<script lang="ts">
export default {
  name: 'ListFilterValuePanel',
}
</script>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import {
  listFilterableFields,
  listRelatedListFilterableFields,
  resolveFilterableFieldPath,
  leafFilterFieldName,
  resolveListFilterConditionLabel,
  type FilterableField,
  type ListFilterCondition,
  type ListFilterRelatedListRef,
} from '@/modules/config/services/listFilterSettings'
import {
  fetchFieldRuntimeMetadata,
  fetchRelatedCollectionOptionById,
  searchRelatedCollectionOptions,
} from '@/modules/entities/services/collectionSchema'
import {
  conditionFieldSpanStyle,
  filterOperatorLabel,
  filterConditionComponentProps,
  isAutoCompleteFilterComponent,
  isEmptyFilterValue,
  isSelectFilterComponent,
  resolveFilterConditionValue,
  resolveFilterValueComponent,
} from '@/core/listFilterUtils'
import {
  resolveRelatedListCascadeAllowedIds,
  sameRelatedListScope,
} from '@/core/relatedListCascade'
import { resolvePrimeVueComponent } from '@/core/primevue'
import {
  isCurrentLocationFilterValue,
  isCurrentUserFilterValue,
  isDynamicFilterValue,
} from '@/core/dynamicFilterValues'
import {
  listLocationLookupSearchFilter,
  mergeListFilterScope,
} from '@/core/locationRegionScope'
import { useTranslation } from '@/core/translation'
import type { PrimeVueComponentType } from '@/interfaces'

interface SelectOption {
  label: string
  value: string | number
}

interface ValueConditionDraft extends ListFilterCondition {
  label: string
  type: string
  component: PrimeVueComponentType
  relatedCollection?: string
  relatedList?: ListFilterRelatedListRef
  schemaCollection?: string
}

const props = defineProps<{
  collection: string
  conditions: ListFilterCondition[]
}>()

const modelValue = defineModel<Record<string, unknown>>({ required: true })

const emit = defineEmits<{
  /** Fired when the user (or a mounted input) changes any condition value. */
  'values-change': []
}>()

const { t } = useTranslation()
const loading = ref(false)
const runtimeFieldProps = reactive<Record<string, Record<string, unknown>>>({})
const autoCompleteSuggestions = reactive<Record<string, SelectOption[]>>({})
const autoCompleteSelections = reactive<Record<string, SelectOption | null>>({})
const autoCompleteTemplates = reactive<Record<string, string | undefined>>({})
const fieldMetaByName = ref<Map<string, ValueConditionDraft>>(new Map())

function conditionMetaKey(condition: {
  id?: string
  field: string
  relatedList?: ListFilterRelatedListRef
}): string {
  if (condition.relatedList?.collection) {
    return `${condition.relatedList.collection}:${condition.relatedList.parentField}:${condition.field}`
  }
  return condition.field
}

const displayConditions = computed<ValueConditionDraft[]>(() =>
  props.conditions.map((condition) => {
    const meta = fieldMetaByName.value.get(conditionMetaKey(condition))
    const label = resolveListFilterConditionLabel(
      condition,
      meta?.label ?? condition.field,
    )
    return {
      ...condition,
      label,
      type: meta?.type ?? condition.type ?? 'string',
      component: meta?.component ?? 'InputText',
      relatedCollection: meta?.relatedCollection,
      schemaCollection: meta?.schemaCollection,
      value: resolveFilterConditionValue(
        modelValue.value,
        condition.id,
        condition.value,
      ),
    }
  }),
)

watch(
  () => [props.collection, props.conditions] as const,
  ([collection, conditions]) => {
    if (!collection || conditions.length === 0) {
      fieldMetaByName.value = new Map()
      return
    }
    void loadFieldMetadata(collection, conditions)
  },
  { immediate: true, deep: true },
)

watch(
  displayConditions,
  (conditions) => {
    void syncAutoCompleteSelections(conditions)
  },
  { deep: true },
)

async function loadFieldMetadata(
  collection: string,
  conditions: ListFilterCondition[],
): Promise<void> {
  loading.value = true
  try {
    const parentFields = await listFilterableFields(collection)
    const nextMeta = new Map<string, ValueConditionDraft>()

    const relatedRefs = new Map<string, ListFilterRelatedListRef>()
    for (const condition of conditions) {
      const related = condition.relatedList
      if (!related?.collection || !related.parentField) continue
      const key = `${related.collection}|${related.parentField}`
      if (!relatedRefs.has(key)) relatedRefs.set(key, related)
    }

    const relatedFieldsByKey = new Map<string, FilterableField[]>()
    await Promise.all(
      [...relatedRefs.entries()].map(async ([key, related]) => {
        try {
          relatedFieldsByKey.set(
            key,
            await listRelatedListFilterableFields(related.collection, related),
          )
        } catch {
          relatedFieldsByKey.set(key, [])
        }
      }),
    )

    for (const condition of conditions) {
      const metaKey = conditionMetaKey(condition)
      let field: FilterableField | undefined
      if (condition.relatedList?.collection) {
        const relatedKey = `${condition.relatedList.collection}|${condition.relatedList.parentField}`
        field = relatedFieldsByKey
          .get(relatedKey)
          ?.find((item) => item.field === condition.field)
        if (!field) {
          field = await resolveFilterableFieldPath(
            condition.relatedList.collection,
            condition.field,
            condition.relatedList,
          )
        }
      } else {
        field = parentFields.find((item) => item.field === condition.field)
        if (!field && condition.field.includes('.')) {
          field = await resolveFilterableFieldPath(collection, condition.field)
        }
      }
      if (!field) continue

      nextMeta.set(metaKey, {
        id: '',
        field: field.field,
        operator: '_eq',
        value: null,
        label: field.label,
        type: field.type,
        component: field.component,
        relatedCollection: field.relatedCollection,
        schemaCollection: field.schemaCollection,
        relatedList: condition.relatedList,
      })

      const owningCollection =
        field.schemaCollection?.trim()
        || condition.relatedList?.collection?.trim()
        || collection
      const metadataField = leafFilterFieldName(field.field) || field.field
      try {
        const metadata = await fetchFieldRuntimeMetadata(
          owningCollection,
          metadataField,
          field.component,
        )
        runtimeFieldProps[metaKey] = metadata.props
        autoCompleteTemplates[metaKey] = metadata.template
      } catch {
        runtimeFieldProps[metaKey] = {}
      }
    }

    fieldMetaByName.value = nextMeta
    coerceEmptySelectValues()
  } finally {
    loading.value = false
  }
}

/**
 * Empty Select/FK values were historically saved as 0 via Number(null).
 * Coerce those back to null so they are omitted from the list query.
 */
function coerceEmptySelectValues(): void {
  let changed = false
  const next = { ...modelValue.value }

  for (const condition of props.conditions) {
    const meta = fieldMetaByName.value.get(conditionMetaKey(condition))
    if (!meta) continue
    if (
      !isSelectFilterComponent(meta.component) &&
      !isAutoCompleteFilterComponent(meta.component)
    ) {
      continue
    }

    const current = resolveFilterConditionValue(
      next,
      condition.id,
      condition.value,
    )
    if (current === 0 || current === '0' || current === '') {
      next[condition.id] = null
      changed = true
    }
  }

  if (!changed) return
  modelValue.value = next
  emit('values-change')
}

function updateConditionValue(conditionId: string, value: unknown): void {
  // Clone Date so parents watching filter JSON / draft identity always see a change.
  const nextValue =
    value instanceof Date ? new Date(value.getTime()) : value
  modelValue.value = {
    ...modelValue.value,
    [conditionId]: nextValue,
  }
  emit('values-change')
  void clearInvalidCascadedValues(conditionId)
}

function isTextFilterComponent(condition: ValueConditionDraft): boolean {
  return condition.component === 'InputText' || condition.component === 'Textarea'
}

/** Text inputs may emit native input while typing more reliably than update:modelValue. */
function onNativeInput(conditionId: string, event: Event): void {
  const target = event.target
  if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) {
    return
  }
  updateConditionValue(conditionId, target.value)
}

function conditionComponent(condition: ValueConditionDraft) {
  const key = conditionMetaKey(condition)
  return resolvePrimeVueComponent(
    resolveFilterValueComponent(
      condition.component,
      runtimeFieldProps[key],
    ),
  )
}

function conditionComponentProps(
  condition: ValueConditionDraft,
): Record<string, unknown> {
  const key = conditionMetaKey(condition)
  return {
    ...filterConditionComponentProps(
      { field: key, component: condition.component },
      runtimeFieldProps,
    ),
    size: 'small',
    class: 'w-full min-w-0',
  }
}

function isNoValueOperator(condition: ValueConditionDraft): boolean {
  return (
    condition.operator === '_null'
    || condition.operator === '_nnull'
    || condition.operator === '_some'
    || condition.operator === '_none'
  )
}

function isAutoCompleteCondition(condition: ValueConditionDraft): boolean {
  return isAutoCompleteFilterComponent(condition.component)
}

function conditionStringValue(condition: ValueConditionDraft): string {
  const value = resolveFilterConditionValue(
    modelValue.value,
    condition.id,
    condition.value,
  )
  if (value === null || value === undefined) return ''
  return String(value)
}

function isSessionTokenCondition(condition: ValueConditionDraft): boolean {
  const value = resolveFilterConditionValue(
    modelValue.value,
    condition.id,
    condition.value,
  )
  return isCurrentUserFilterValue(value) || isCurrentLocationFilterValue(value)
}

function sessionTokenLabel(condition: ValueConditionDraft): string {
  const value = resolveFilterConditionValue(
    modelValue.value,
    condition.id,
    condition.value,
  )
  if (isCurrentUserFilterValue(value)) {
    return t('view.dynamicValue.sessionUserToken', '$CURRENT_USER')
  }
  return t('view.dynamicValue.sessionLocationToken', '$CURRENT_LOCATION')
}

function operatorLabel(operator: string): string {
  return t(`filter.${operatorKey(operator)}`, filterOperatorLabel(operator))
}

function operatorKey(operator: string): string {
  const map: Record<string, string> = {
    _eq: 'equals',
    _neq: 'notEquals',
    _contains: 'contains',
    _gt: 'greaterThan',
    _gte: 'greaterOrEqual',
    _lt: 'lessThan',
    _lte: 'lessOrEqual',
    _null: 'isEmpty',
    _nnull: 'isNotEmpty',
    _some: 'hasRecords',
    _none: 'noRecords',
  }
  return map[operator] ?? operator
}

function siblingCascadeConditions(
  condition: ValueConditionDraft,
): ListFilterCondition[] {
  if (!condition.relatedList?.collection) return []
  return displayConditions.value.filter(
    (item) =>
      item.id !== condition.id
      && sameRelatedListScope(item.relatedList, condition.relatedList)
      && item.field !== condition.field,
  )
}

async function cascadeAllowedIdsFor(
  condition: ValueConditionDraft,
): Promise<Array<string | number> | null> {
  const siblingCollection = condition.relatedList?.collection?.trim()
  const targetField = condition.field?.trim().split('.')[0] ?? ''
  if (!siblingCollection || !targetField || !condition.relatedCollection) {
    return null
  }

  const siblings = siblingCascadeConditions(condition).map((item) => ({
    field: item.field,
    operator: item.operator,
    type: item.type,
    value: resolveFilterConditionValue(
      modelValue.value,
      item.id,
      item.value,
    ),
  }))

  return resolveRelatedListCascadeAllowedIds({
    siblingCollection,
    targetField,
    siblingConditions: siblings,
  })
}

async function searchAutoCompleteOptions(
  condition: ValueConditionDraft,
  event: { query?: string },
): Promise<void> {
  if (!condition.relatedCollection) {
    autoCompleteSuggestions[condition.id] = []
    return
  }

  try {
    const allowedIds = await cascadeAllowedIdsFor(condition)
    if (allowedIds && allowedIds.length === 0) {
      autoCompleteSuggestions[condition.id] = []
      return
    }

    const cascadeFilter = allowedIds ? { id: { _in: allowedIds } } : null
    const regionFilter = await listLocationLookupSearchFilter(condition)
    const scopeFilter = mergeListFilterScope(cascadeFilter, regionFilter)

    autoCompleteSuggestions[condition.id] = await searchRelatedCollectionOptions(
      condition.relatedCollection,
      event.query ?? '',
      autoCompleteTemplates[conditionMetaKey(condition)],
      null,
      scopeFilter ? { filter: scopeFilter } : undefined,
    )
  } catch {
    autoCompleteSuggestions[condition.id] = []
  }
}

function updateAutoCompleteValue(
  condition: ValueConditionDraft,
  value: SelectOption | null,
): void {
  autoCompleteSelections[condition.id] = value
  updateConditionValue(condition.id, value?.value ?? null)
}

/**
 * When Equipment Set (or another sibling filter) changes, clear dependent
 * AutoComplete values that are no longer in the allowed id set.
 */
async function clearInvalidCascadedValues(
  changedConditionId?: string,
): Promise<void> {
  const targets = displayConditions.value.filter(
    (condition) =>
      isAutoCompleteCondition(condition)
      && condition.relatedList?.collection
      && condition.relatedCollection
      && condition.id !== changedConditionId,
  )

  let changed = false
  const next = { ...modelValue.value }

  for (const condition of targets) {
    const current = resolveFilterConditionValue(
      next,
      condition.id,
      condition.value,
    )
    if (isEmptyFilterValue(current)) continue

    const allowedIds = await cascadeAllowedIdsFor(condition)
    if (allowedIds === null) continue
    const allowed = new Set(allowedIds.map((id) => String(id)))
    if (allowed.has(String(current))) continue

    next[condition.id] = null
    autoCompleteSelections[condition.id] = null
    changed = true
  }

  if (!changed) return
  modelValue.value = next
  emit('values-change')
}

async function syncAutoCompleteSelections(
  items: ValueConditionDraft[],
): Promise<void> {
  for (const condition of items.filter(isAutoCompleteCondition)) {
    const value = resolveFilterConditionValue(
      modelValue.value,
      condition.id,
      condition.value,
    )
    if (
      !condition.relatedCollection ||
      isDynamicFilterValue(value) ||
      (typeof value !== 'string' && typeof value !== 'number')
    ) {
      autoCompleteSelections[condition.id] = null
      continue
    }

    const option = await fetchRelatedCollectionOptionById(
      condition.relatedCollection,
      value,
      autoCompleteTemplates[conditionMetaKey(condition)],
    )
    autoCompleteSelections[condition.id] = option
  }
}
</script>

<template>
  <section class="list-filter-value-panel grid w-full min-w-0 grid-cols-12 gap-x-3 gap-y-2">
    <div
      v-for="condition in displayConditions"
      :key="condition.id"
      class="list-filter-value-panel__field flex min-w-[12rem] flex-row items-center gap-2"
      :style="conditionFieldSpanStyle(condition)"
    >
      <label
        class="list-filter-value-panel__label shrink-0 text-surface-600 text-[0.75rem] font-medium leading-none whitespace-nowrap"
        :title="`${condition.label} (${operatorLabel(condition.operator)})`"
      >
        {{ condition.label }}
        <span
          v-if="condition.required"
          class="text-red-500"
          :title="t('filter.requiredHint', 'Do not show results until this filter has a value')"
        >*</span>
      </label>
      <div class="list-filter-value-panel__control relative min-w-[12rem] flex-1">
        <InputText
          v-if="isNoValueOperator(condition)"
          model-value=""
          disabled
          size="small"
          class="w-full"
          :placeholder="operatorLabel(condition.operator)"
        />
        <InputText
          v-else-if="isSessionTokenCondition(condition)"
          :model-value="sessionTokenLabel(condition)"
          disabled
          size="small"
          class="w-full"
        />
        <component
          :is="conditionComponent(condition)"
          v-else-if="
            conditionComponent(condition) &&
            !isAutoCompleteCondition(condition)
          "
          :model-value="resolveFilterConditionValue(modelValue, condition.id, condition.value)"
          v-bind="conditionComponentProps(condition)"
          @update:model-value="updateConditionValue(condition.id, $event)"
          @input="
            isTextFilterComponent(condition)
              ? onNativeInput(condition.id, $event)
              : undefined
          "
        />
        <component
          :is="conditionComponent(condition)"
          v-else-if="conditionComponent(condition)"
          :model-value="autoCompleteSelections[condition.id]"
          :suggestions="autoCompleteSuggestions[condition.id] ?? []"
          v-bind="conditionComponentProps(condition)"
          @update:model-value="updateAutoCompleteValue(condition, $event)"
          @complete="searchAutoCompleteOptions(condition, $event)"
        />
        <InputText
          v-else
          :model-value="conditionStringValue(condition)"
          size="small"
          class="w-full"
          :placeholder="t('filter.value', 'Value')"
          @update:model-value="updateConditionValue(condition.id, $event)"
          @input="onNativeInput(condition.id, $event)"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.list-filter-value-panel {
  position: relative;
  z-index: 1;
}

.list-filter-value-panel__field {
  /* Keep usable controls in narrow master panes / small Field width spans. */
  min-width: 12rem;
}

.list-filter-value-panel__control {
  min-width: 12rem;
  overflow: visible;
}

/* Fill the control; do NOT min-width inner inputs — that pushes AutoComplete's
   dropdown button outside the box in narrow detail-mode panes. */
.list-filter-value-panel__control :deep(.p-inputtext),
.list-filter-value-panel__control :deep(.p-select),
.list-filter-value-panel__control :deep(.p-autocomplete),
.list-filter-value-panel__control :deep(.p-datepicker),
.list-filter-value-panel__control :deep(.p-inputnumber) {
  max-width: 100%;
  min-width: 0;
  width: 100%;
}

.list-filter-value-panel__control :deep(.p-autocomplete),
.list-filter-value-panel__control :deep(.p-select) {
  display: flex;
  position: relative;
}

.list-filter-value-panel__control :deep(.p-autocomplete-dropdown),
.list-filter-value-panel__control :deep(.p-select-dropdown) {
  flex-shrink: 0;
}

.list-filter-value-panel__control :deep(.p-autocomplete:has(.p-autocomplete-dropdown) .p-autocomplete-input),
.list-filter-value-panel__control :deep(.p-autocomplete:has(.p-autocomplete-dropdown) .p-inputtext) {
  flex: 1 1 auto;
  min-width: 0;
  width: 1%;
}
</style>
