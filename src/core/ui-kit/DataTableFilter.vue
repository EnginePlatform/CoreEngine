<script lang="ts">
export default {
  name: 'DataTableFilter',
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { VueDraggableNext } from 'vue-draggable-next'
import { useConfirm } from 'openvue/useconfirm'
import RelatedFieldTreePanel from '@/modules/config/components/RelatedFieldTreePanel.vue'
import type { RelatedFieldTreeNode } from '@/core/relatedFieldTree'
import {
  listFilterableFields,
  listRelatedListFilterOptions,
  toListFilterRelatedListRef,
  resolveFilterableFieldPath,
  leafFilterFieldName,
  ALL_RECORDS_FILTER_ID,
  ALL_RECORDS_FILTER,
  DEFAULT_FILTER_FIELD_WIDTH,
  RELATED_LIST_OPERATOR_NONE,
  RELATED_LIST_OPERATOR_SOME,
  RELATED_LIST_RECORDS_FIELD,
  resolveConditionFieldWidth,
  resolveListFilterConditionDefaultLabel,
  resolveListFilterConditionLabel,
  type FilterLogic,
  type FilterableField,
  type ListFilterCondition,
  type ListFilterRelatedListRef,
  type RelatedListFilterOption,
  type SavedListFilter,
} from '@/modules/config/services/listFilterSettings'
import {
  deleteListView,
  loadListViews,
  resolveListViewsForCurrentUser,
  saveListView,
  savePredefinedViewTableSettings,
} from '@/modules/config/services/listViewSettings'
import { isPredefinedListViewId } from '@/interfaces/listViews'
import {
  fetchFieldRuntimeMetadata,
  fetchRelatedCollectionOptionById,
  searchRelatedCollectionOptions,
} from '@/modules/entities/services/collectionSchema'
import { useTranslation } from '@/core/translation'
import { buildRoleSelectOptions, roleIdToSelectValue, selectValueToRoleId } from '@/core/settingRoleUtils'
import {
  normalizeConditionValue,
  isEmptyFilterValue,
  filterConditionComponentProps,
  isAutoCompleteFilterComponent,
  isRelatedListExistenceCondition,
  resolveFilterValueComponent,
} from '@/core/listFilterUtils'
import {
  resolveRelatedListCascadeAllowedIds,
  sameRelatedListScope,
} from '@/core/relatedListCascade'
import { isDateComponent } from '@/core/dateFormatting'
import {
  DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION,
  DYNAMIC_FILTER_TOKEN_CURRENT_USER,
  DYNAMIC_FILTER_TOKEN_TODAY,
  DYNAMIC_FILTER_TOKEN_YESTERDAY,
  isCurrentLocationFilterValue,
  isCurrentUserFilterValue,
  isDynamicFilterValue,
  isLocationLookupFilterField,
  isUserLookupFilterField,
  resolveDynamicFilterValue,
} from '@/core/dynamicFilterValues'
import { resolvePrimeVueComponent } from '@/core/primevue'
import { DIALOG_SORTABLE_ATTRS } from '@/modules/config/utils/dialogSortable'
import type { DataTableSettings, AppRoleOption, PrimeVueComponentType, SavedListView } from '@/interfaces'
import {
  RECENTLY_VIEWED_FILTER,
  RECENTLY_VIEWED_FILTER_ID,
} from '@/modules/dashboard/services/recentRecords'

type DraggableFilterField = FilterableField & {
  id: string
  operator: string
  value: string
}

type PaletteTab = 'fields' | 'relatedLists'

interface SelectOption {
  label: string
  value: string | number
}

interface FilterConditionDraft extends Omit<ListFilterCondition, 'value' | 'label'> {
  label: string
  /** Field / related-list name used when the custom label is empty. */
  defaultLabel: string
  type: string
  component: PrimeVueComponentType
  relatedCollection?: string
  relatedList?: ListFilterRelatedListRef
  value: unknown
  userVisible?: boolean
  required?: boolean
  fieldWidth?: number
}

const props = withDefaults(
  defineProps<{
    collection: string
    selectedFilterId?: string | null
    pinnedFilterId?: string | null
    showBuilder?: boolean
    viewTableSettings?: Pick<
      DataTableSettings,
      | 'columns'
      | 'sort'
      | 'groupBy'
      | 'recordLinkField'
      | 'inlineEditRefresh'
      | 'inlineEditRefreshFields'
    > | null
    roleId?: string | null
    roleOptions?: AppRoleOption[]
    setupMode?: boolean
    lockPredefinedView?: boolean
    createNew?: boolean
    setupLayout?: 'collapse' | 'tabs'
    setupTab?: 'fields' | 'filter' | 'barcode'
  }>(),
  {
    selectedFilterId: null,
    pinnedFilterId: null,
    showBuilder: true,
    viewTableSettings: null,
    roleId: null,
    roleOptions: () => [],
    setupMode: false,
    lockPredefinedView: false,
    createNew: false,
    setupLayout: 'collapse',
    setupTab: 'fields',
  },
)
const confirm = useConfirm()
const { t } = useTranslation()

const emit = defineEmits<{
  viewSelected: [view: SavedListView | SavedListFilter | null]
  viewSaved: [view: SavedListView]
  /** Live filter criteria for the selected / edited list view (DocEngine meta.filter). */
  filterConditions: [conditions: ListFilterCondition[]]
  pinFilter: [filterId: string | null]
  'update:roleId': [value: string | null]
  'update:setupTab': [value: 'fields' | 'filter' | 'barcode']
}>()

const setupTabsMode = computed(() => props.setupMode && props.setupLayout === 'tabs')

const fields = ref<FilterableField[]>([])
const relatedListOptions = ref<RelatedListFilterOption[]>([])
const relatedListFields = ref<FilterableField[]>([])
const paletteTab = ref<PaletteTab>('fields')
const selectedRelatedListId = ref<string | null>(null)
const conditions = ref<FilterConditionDraft[]>([])
const conditionFieldNameWidth = computed(() => {
  let longest = 1
  for (const condition of conditions.value) {
    longest = Math.max(longest, condition.field.length)
  }
  return `${longest + 1}ch`
})
const savedViews = ref<SavedListView[]>([])
const selectedFilterIdModel = ref<string | null>(null)
const editingFilterId = ref<string | null>(null)
const filterName = ref('')
const logic = ref<FilterLogic>('and')
const showDesigner = ref(false)
/** Setup List view: Filter panel starts collapsed. */
const filterPanelCollapsed = ref(true)

const paletteTabOptions = computed(() => [
  { label: t('filter.fields', 'Fields'), value: 'fields' as const },
  { label: t('filter.relatedLists', 'Related lists'), value: 'relatedLists' as const },
])

const selectedRelatedList = computed(() =>
  relatedListOptions.value.find((item) => item.id === selectedRelatedListId.value) ?? null,
)

const pendingPaletteDrag = ref<{
  node: RelatedFieldTreeNode
  relatedList?: ListFilterRelatedListRef
} | null>(null)

const relatedListPaletteRef = computed(() =>
  selectedRelatedList.value
    ? toListFilterRelatedListRef(selectedRelatedList.value)
    : undefined,
)

const activePaletteFields = computed<FilterableField[]>(() => {
  if (paletteTab.value !== 'relatedLists') return []
  return selectedRelatedList.value
    ? [relatedListRecordsField(selectedRelatedList.value)]
    : []
})

function toEmittedFilterConditions(
  source: Array<
    Pick<
      ListFilterCondition,
      | 'id'
      | 'field'
      | 'operator'
      | 'value'
      | 'type'
      | 'label'
      | 'userVisible'
      | 'required'
      | 'fieldWidth'
      | 'relatedList'
    > & { defaultLabel?: string }
  >,
): ListFilterCondition[] {
  return source.map((condition) => {
    const label = persistedConditionLabel(condition)
    return {
      id: condition.id,
      field: condition.field,
      operator: condition.operator,
      value: condition.value,
      ...(condition.type ? { type: condition.type } : {}),
      ...(label ? { label } : {}),
      ...(condition.userVisible === false ? { userVisible: false } : {}),
      ...(condition.required === true ? { required: true } : {}),
      ...(condition.fieldWidth ? { fieldWidth: condition.fieldWidth } : {}),
      ...(condition.relatedList ? { relatedList: condition.relatedList } : {}),
    }
  })
}

function persistedConditionLabel(condition: {
  label?: string
  defaultLabel?: string
}): string | undefined {
  const trimmed = condition.label?.trim() ?? ''
  if (!trimmed) return undefined
  if (condition.defaultLabel && trimmed === condition.defaultLabel.trim()) {
    return undefined
  }
  return trimmed
}

/** Prefer live designer rows; fall back to the selected saved view body. */
function emitCurrentFilterConditions(
  view: SavedListView | SavedListFilter | null = null,
): void {
  if (showDesigner.value && conditions.value.length > 0) {
    emit('filterConditions', toEmittedFilterConditions(conditions.value))
    return
  }
  if (view?.conditions?.length) {
    emit('filterConditions', toEmittedFilterConditions(view.conditions))
    return
  }
  const selected = savedViews.value.find(
    (item) => item.id === selectedFilterIdModel.value,
  )
  emit(
    'filterConditions',
    selected?.conditions?.length
      ? toEmittedFilterConditions(selected.conditions)
      : [],
  )
}
const loading = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const status = ref<string | null>(null)
const runtimeFieldProps = reactive<Record<string, Record<string, unknown>>>({})
const autoCompleteSuggestions = reactive<Record<string, SelectOption[]>>({})
const autoCompleteSelections = reactive<Record<string, SelectOption | null>>({})
const autoCompleteTemplates = reactive<Record<string, string | undefined>>({})
const dateValueModes = reactive<Record<string, 'fixed' | 'relative'>>({})

const dateValueModeOptions = computed(() => [
  { label: t('view.dynamicValue.fixedDate', 'Fixed date'), value: 'fixed' as const },
  { label: t('view.dynamicValue.relativeDate', 'Relative date'), value: 'relative' as const },
])

const dynamicDateValueOptions = computed(() => [
  { label: t('view.dynamicValue.today', 'Today'), value: DYNAMIC_FILTER_TOKEN_TODAY },
  { label: t('view.dynamicValue.yesterday', 'Yesterday'), value: DYNAMIC_FILTER_TOKEN_YESTERDAY },
])

const locationValueModeOptions = computed(() => [
  { label: t('view.dynamicValue.fixedLocation', 'Fixed location'), value: 'fixed' as const },
  {
    label: t('view.dynamicValue.sessionLocation', 'Session location'),
    value: 'session' as const,
  },
])

const userValueModeOptions = computed(() => [
  { label: t('view.dynamicValue.fixedUser', 'Fixed user'), value: 'fixed' as const },
  {
    label: t('view.dynamicValue.sessionUser', 'Session user'),
    value: 'session' as const,
  },
])

const LOGIC_OPTIONS = [
  { label: t('filter.allConditions', 'All conditions (AND)'), value: 'and' },
  { label: t('filter.anyCondition', 'Any condition (OR)'), value: 'or' },
]

const CONDITION_OPTIONS = [
  { label: t('filter.equals', 'Equals'), value: '_eq' },
  { label: t('filter.notEquals', 'Not equals'), value: '_neq' },
  { label: t('filter.contains', 'Contains'), value: '_contains' },
  { label: t('filter.greaterThan', 'Greater than'), value: '_gt' },
  { label: t('filter.greaterOrEqual', 'Greater or equal'), value: '_gte' },
  { label: t('filter.lessThan', 'Less than'), value: '_lt' },
  { label: t('filter.lessOrEqual', 'Less or equal'), value: '_lte' },
  { label: t('filter.isEmpty', 'Is empty'), value: '_null' },
  { label: t('filter.isNotEmpty', 'Is not empty'), value: '_nnull' },
]

const RELATED_LIST_EXISTENCE_OPTIONS = [
  { label: t('filter.hasRecords', 'Has records'), value: RELATED_LIST_OPERATOR_SOME },
  { label: t('filter.noRecords', 'No records'), value: RELATED_LIST_OPERATOR_NONE },
]

const savedFilterOptions = computed(() => [
  { label: t('view.allRecords', 'All records'), value: ALL_RECORDS_FILTER_ID },
  {
    label: t('filter.recentlyViewed', 'Recently Viewed'),
    value: RECENTLY_VIEWED_FILTER_ID,
  },
  ...savedViews.value.map((view) => ({
    label: view.name,
    value: view.id,
  })),
])
const canEditSelectedFilter = computed(() =>
  Boolean(selectedFilterIdModel.value) &&
    selectedFilterIdModel.value !== RECENTLY_VIEWED_FILTER_ID &&
    selectedFilterIdModel.value !== ALL_RECORDS_FILTER_ID,
)
const canDeleteSetupView = computed(() =>
  props.setupMode && Boolean(editingFilterId.value) && !isSetupPredefinedView.value,
)
const roleSelectOptions = computed(() =>
  buildRoleSelectOptions(
    props.roleOptions,
    t('layoutRole.defaultRole', 'Default (all roles)'),
  ),
)
const isVirtualSelectedView = computed(() =>
  selectedFilterIdModel.value === ALL_RECORDS_FILTER_ID ||
  selectedFilterIdModel.value === RECENTLY_VIEWED_FILTER_ID,
)
const isSetupPredefinedView = computed(() => {
  if (!props.setupMode || props.createNew) return false
  if (props.lockPredefinedView) return true
  const filterId = props.selectedFilterId ?? selectedFilterIdModel.value
  if (!filterId) return false
  return isPredefinedListViewId(filterId)
})
const setupSaveLabel = computed(() =>
  isSetupPredefinedView.value
    ? t('view.saveColumns', 'Save columns')
    : t('view.saveView', 'Save view'),
)
const filterDesignerButtonLabel = computed(() =>
  showDesigner.value
    ? t('filter.hideDesigner', 'Hide filter')
    : t('filter.editSelected', 'Edit filter'),
)
const isCurrentFilterPinned = computed(() =>
  Boolean(selectedFilterIdModel.value) &&
    selectedFilterIdModel.value === props.pinnedFilterId,
)

function togglePinFilter(): void {
  const next = isCurrentFilterPinned.value ? null : (selectedFilterIdModel.value || null)
  emit('pinFilter', next)
}

/** Writable copy — computed lists break vue-draggable-next Sortable clone. */
const draggableFields = ref<DraggableFilterField[]>([])

watch(
  activePaletteFields,
  (nextFields) => {
    draggableFields.value = nextFields.map((field) => ({
      ...field,
      id: field.relatedList
        ? `related_${field.relatedList.collection}_${field.field}`
        : `field_${field.field}`,
      operator: '_eq',
      value: '',
    }))
    void syncRuntimeFieldMetadata(nextFields)
  },
  { deep: true, immediate: true },
)

watch(paletteTab, (tab) => {
  if (tab !== 'relatedLists') return
  if (!selectedRelatedListId.value && relatedListOptions.value.length) {
    void selectRelatedList(relatedListOptions.value[0]!.id)
  }
})

watch(
  () => props.collection,
  (collection) => {
    if (!collection) return
    void loadFilterState(collection)
  },
  { immediate: true },
)

watch(
  conditions,
  () => {
    if (!props.setupMode) return
    emitCurrentFilterConditions()
  },
  { deep: true },
)

watch(
  () => [props.selectedFilterId, props.createNew] as const,
  () => {
    selectedFilterIdModel.value = resolveSelectedFilterId()
    if (props.setupMode) {
      syncSetupViewSelection()
    }
  },
)

watch(
  () => props.createNew,
  () => {
    if (!props.setupMode || !props.createNew) return
    syncSetupViewSelection()
  },
)

watch(isVirtualSelectedView, (virtual) => {
  if (virtual && props.showBuilder !== false) {
    clearBuilder()
    showDesigner.value = false
  }
})

function resolveSelectedFilterId(): string | null {
  if (props.createNew) return null
  return props.selectedFilterId ?? ALL_RECORDS_FILTER_ID
}

function beginNewSetupView(): void {
  clearBuilder()
  selectedFilterIdModel.value = null
  editingFilterId.value = null
  filterName.value = ''
  showDesigner.value = setupTabsMode.value
  emit('viewSelected', null)
  emitCurrentFilterConditions(null)
}

async function loadFilterState(collection: string): Promise<void> {
  loading.value = true
  error.value = null
  status.value = null
  selectedFilterIdModel.value = resolveSelectedFilterId()
  conditions.value = []
  filterName.value = ''
  showDesigner.value = false
  paletteTab.value = 'fields'
  selectedRelatedListId.value = null
  relatedListFields.value = []
  relatedListOptions.value = []

  try {
    const [nextFields, nextViews, nextRelatedLists] = await Promise.all([
      props.showBuilder === false
        ? Promise.resolve([])
        : listFilterableFields(collection),
      props.showBuilder === false
        ? resolveListViewsForCurrentUser(collection)
        : loadListViews(collection, props.setupMode ? undefined : props.roleId),
      props.showBuilder === false
        ? Promise.resolve([] as RelatedListFilterOption[])
        : listRelatedListFilterOptions(collection),
    ])

    fields.value = nextFields
    savedViews.value = nextViews
    relatedListOptions.value = nextRelatedLists
  } catch (err) {
    error.value =
      err instanceof Error ? err.message : t('view.loadError', 'Failed to load list views.')
  } finally {
    loading.value = false
    syncSetupViewSelection()
  }
}

function syncSetupViewSelection(): void {
  if (!props.setupMode) return

  const filterId = props.selectedFilterId
  if (filterId === ALL_RECORDS_FILTER_ID) {
    clearBuilder()
    selectedFilterIdModel.value = ALL_RECORDS_FILTER_ID
    filterName.value = t('view.allRecords', 'All records')
    emit('viewSelected', ALL_RECORDS_FILTER)
    emitCurrentFilterConditions(ALL_RECORDS_FILTER)
    return
  }

  if (filterId === RECENTLY_VIEWED_FILTER_ID) {
    clearBuilder()
    selectedFilterIdModel.value = RECENTLY_VIEWED_FILTER_ID
    filterName.value = t('filter.recentlyViewed', 'Recently Viewed')
    emit('viewSelected', RECENTLY_VIEWED_FILTER)
    emitCurrentFilterConditions(RECENTLY_VIEWED_FILTER)
    return
  }

  if (!filterId) {
    if (props.createNew) {
      beginNewSetupView()
    } else {
      clearBuilder()
    }
    emitCurrentFilterConditions(null)
    return
  }

  const view = savedViews.value.find((item) => item.id === filterId)
  if (!view) return

  selectedFilterIdModel.value = view.id
  editingFilterId.value = view.id
  filterName.value = view.name
  logic.value = view.logic
  emit('update:roleId', view.roleId ?? null)
  emit('viewSelected', view)
  emitCurrentFilterConditions(view)
  if (setupTabsMode.value) {
    loadViewIntoDesigner(view)
    showDesigner.value = true
  }
}

function cloneField(field: DraggableFilterField): FilterConditionDraft {
  const relatedList = field.relatedList
  const defaultLabel = resolveListFilterConditionDefaultLabel(
    { field: field.field, relatedList },
    field.label,
  )
  return {
    id: `flt_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    field: field.field,
    label: defaultLabel,
    defaultLabel,
    type: field.type,
    component: field.component,
    relatedCollection: field.relatedCollection,
    ...(relatedList ? { relatedList } : {}),
    operator: field.field === RELATED_LIST_RECORDS_FIELD
      ? RELATED_LIST_OPERATOR_SOME
      : '_eq',
    value: defaultConditionValue(field),
    userVisible: true,
    required: false,
    fieldWidth: DEFAULT_FILTER_FIELD_WIDTH,
  }
}

async function selectRelatedList(relatedListId: string): Promise<void> {
  const option = relatedListOptions.value.find((item) => item.id === relatedListId)
  selectedRelatedListId.value = option?.id ?? null
  relatedListFields.value = option ? [relatedListRecordsField(option)] : []
}

async function resolveDesignerFieldMeta(
  condition: ListFilterCondition,
): Promise<FilterableField | undefined> {
  if (condition.field === RELATED_LIST_RECORDS_FIELD && condition.relatedList) {
    const option =
      relatedListOptions.value.find(
        (item) =>
          item.relatedCollection === condition.relatedList?.collection
          && item.parentField === condition.relatedList?.parentField,
      ) ?? relatedListOptions.value.find(
        (item) => item.relatedCollection === condition.relatedList?.collection,
      )
    return option ? relatedListRecordsField(option) : resolveConditionFieldMeta(condition)
  }

  const host =
    condition.relatedList?.collection?.trim() || props.collection
  try {
    const resolved = await resolveFilterableFieldPath(
      host,
      condition.field,
      condition.relatedList,
    )
    if (resolved) return resolved
  } catch {
    // Fall through to the in-memory palette cache.
  }
  return resolveConditionFieldMeta(condition)
}

async function addFilterableField(field: FilterableField): Promise<void> {
  const draftField: DraggableFilterField = {
    ...field,
    id: field.relatedList
      ? `related_${field.relatedList.collection}_${field.field}`
      : `field_${field.field}`,
    operator: '_eq',
    value: '',
  }
  const condition = cloneField(draftField)
  conditions.value.push(condition)
  await syncRuntimeFieldMetadata([field])
  if (isAutoCompleteCondition(condition)) {
    await syncAutoCompleteSelections([condition])
  }
}

async function addFilterFieldFromTreeNode(
  node: RelatedFieldTreeNode,
  relatedList?: ListFilterRelatedListRef,
): Promise<void> {
  const host = relatedList?.collection?.trim() || props.collection
  if (!host) return
  try {
    const meta = await resolveFilterableFieldPath(host, node.value, relatedList)
    if (!meta) return
    await addFilterableField({
      ...meta,
      label: node.labelPath || meta.label,
    })
  } catch {
    // Ignore fields that cannot be resolved for filtering.
  }
}

function onPaletteTreeDragStart(
  node: RelatedFieldTreeNode,
  relatedList?: ListFilterRelatedListRef,
): void {
  pendingPaletteDrag.value = { node, relatedList }
  onFilterDragStart()
}

function onPaletteTreeDragEnd(): void {
  pendingPaletteDrag.value = null
  onFilterDragEnd()
}

function onPaletteDragOver(event: DragEvent): void {
  if (!pendingPaletteDrag.value) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

function onPaletteDrop(event: DragEvent): void {
  const pending = pendingPaletteDrag.value
  if (!pending) return
  event.preventDefault()
  pendingPaletteDrag.value = null
  onFilterDragEnd()
  void addFilterFieldFromTreeNode(pending.node, pending.relatedList)
}

function conditionRuntimeKey(condition: {
  field: string
  relatedList?: ListFilterRelatedListRef
}): string {
  if (condition.relatedList?.collection) {
    return `${condition.relatedList.collection}:${condition.field}`
  }
  return condition.field
}

function fieldRuntimeKey(field: FilterableField): string {
  if (field.relatedList?.collection) {
    return `${field.relatedList.collection}:${field.field}`
  }
  return field.field
}

function resolveConditionFieldMeta(
  condition: ListFilterCondition,
): FilterableField | undefined {
  if (condition.relatedList?.collection) {
    const match = relatedListFields.value.find(
      (item) =>
        item.field === condition.field
        && item.relatedList?.collection === condition.relatedList?.collection
        && item.relatedList?.parentField === condition.relatedList?.parentField,
    )
    if (match) return match
  }
  return fields.value.find((item) => item.field === condition.field)
}

/** forceFallback drag otherwise paints a native text selection across the page. */
function onFilterDragStart(): void {
  window.getSelection()?.removeAllRanges()
  document.documentElement.style.userSelect = 'none'
}

function onFilterDragEnd(): void {
  document.documentElement.style.userSelect = ''
  window.getSelection()?.removeAllRanges()
}

onBeforeUnmount(() => {
  document.documentElement.style.userSelect = ''
})

function restoreConditionLabel(condition: FilterConditionDraft): void {
  if (!condition.label.trim()) {
    condition.label = condition.defaultLabel
  }
}

function removeCondition(index: number): void {
  conditions.value.splice(index, 1)
}

/** Required filters must stay user-visible so the value can be entered on the list page. */
function setConditionRequired(condition: FilterConditionDraft, required: boolean): void {
  condition.required = required
  if (required) condition.userVisible = true
}

function clearBuilder(): void {
  conditions.value = []
  filterName.value = ''
  logic.value = 'and'
  editingFilterId.value = null
  status.value = null
  error.value = null
  syncDateValueModes([])
}

function openNewView(): void {
  if (props.showBuilder === false) return
  clearBuilder()
  if (isVirtualSelectedView.value) {
    editingFilterId.value = null
  }
  showDesigner.value = true
}

function toggleFilterDesigner(): void {
  if (props.showBuilder === false) return
  if (isSetupPredefinedView.value) return

  if (showDesigner.value) {
    showDesigner.value = false
    if (props.setupMode) filterPanelCollapsed.value = true
    return
  }

  editSelectedFilter()
  if (props.setupMode) filterPanelCollapsed.value = false
}

function onSetupFilterPanelToggle(collapsed: boolean): void {
  filterPanelCollapsed.value = collapsed
  if (collapsed) {
    showDesigner.value = false
    return
  }
  expandSetupFilterDesigner()
}

watch(showDesigner, (open) => {
  if (props.setupMode && !setupTabsMode.value && !open) {
    filterPanelCollapsed.value = true
  }
})

watch(
  () => [setupTabsMode.value, props.setupTab, isSetupPredefinedView.value] as const,
  ([tabsMode, tab, predefined]) => {
    if (!tabsMode) return
    if (predefined && tab === 'filter') {
      emit('update:setupTab', 'fields')
      return
    }
    if (tab === 'filter') expandSetupFilterDesigner()
  },
)

function expandSetupFilterDesigner(): void {
  if (props.showBuilder === false || isSetupPredefinedView.value) return
  const view = savedViews.value.find(
    (item) => item.id === selectedFilterIdModel.value,
  )
  if (view) {
    showDesigner.value = true
    loadViewIntoDesigner(view)
    return
  }
  showDesigner.value = true
}

function confirmDuplicateRoleSave(existingName: string): Promise<boolean> {
  return new Promise((resolve) => {
    confirm.require({
      message: t(
        'setup.duplicateRoleListViewConfirm',
        'Another list view "{name}" already uses this role. Save this configuration anyway?',
        { name: existingName },
      ),
      header: t('setup.duplicateRoleListViewTitle', 'Role already in use'),
      icon: 'pi pi-exclamation-triangle',
      rejectProps: {
        label: t('common.cancel', 'Cancel'),
        severity: 'secondary',
        outlined: true,
      },
      acceptProps: {
        label: t('common.save', 'Save'),
        severity: 'warning',
      },
      accept: () => resolve(true),
      reject: () => resolve(false),
    })
  })
}

async function saveView(): Promise<void> {
  if (!props.viewTableSettings?.columns?.length) {
    error.value = t('view.columnsRequired', 'Configure at least one column before saving.')
    return
  }

  if (isVirtualSelectedView.value || isSetupPredefinedView.value) {
    const viewId = selectedFilterIdModel.value
      ?? props.selectedFilterId
      ?? ALL_RECORDS_FILTER_ID
    if (!isPredefinedListViewId(viewId)) return

    saving.value = true
    error.value = null
    status.value = null

    try {
      await savePredefinedViewTableSettings(props.collection, viewId, {
        columns: props.viewTableSettings.columns,
        sort: props.viewTableSettings.sort ?? null,
        groupBy: props.viewTableSettings.groupBy ?? null,
        recordLinkField: props.viewTableSettings.recordLinkField ?? null,
        inlineEditRefresh: props.viewTableSettings.inlineEditRefresh ?? 'off',
        inlineEditRefreshFields: props.viewTableSettings.inlineEditRefreshFields ?? [],
      }, props.roleId)
      status.value = t('view.columnsSaved', 'View columns saved.')
      emit('viewSaved', {
        id: viewId,
        name: viewId === ALL_RECORDS_FILTER_ID
          ? t('view.allRecords', 'All records')
          : t('filter.recentlyViewed', 'Recently Viewed'),
        roleId: props.roleId ?? null,
        logic: 'and',
        conditions: [],
        columns: props.viewTableSettings.columns,
        sort: props.viewTableSettings?.sort ?? null,
        groupBy: props.viewTableSettings?.groupBy ?? null,
        recordLinkField: props.viewTableSettings?.recordLinkField ?? null,
      })
    } catch (err) {
      error.value =
        err instanceof Error ? err.message : t('view.saveError', 'Failed to save list view.')
    } finally {
      saving.value = false
    }
    return
  }

  if (setupTabsMode.value && !showDesigner.value) {
    expandSetupFilterDesigner()
  }

  if (props.setupMode && !showDesigner.value) {
    const name = filterName.value.trim()
    if (!name) {
      error.value = t('view.enterName', 'Enter view name before saving.')
      return
    }

    const currentId = editingFilterId.value ?? ''
    const duplicateRoleView = savedViews.value.find(
      (item) =>
        item.id !== currentId
        && item.roleId === (props.roleId ?? null),
    )
    if (duplicateRoleView) {
      const proceed = await confirmDuplicateRoleSave(duplicateRoleView.name)
      if (!proceed) return
    }

    saving.value = true
    error.value = null
    status.value = null

    try {
      const existing = editingFilterId.value
        ? savedViews.value.find((item) => item.id === editingFilterId.value)
        : null
      const view: SavedListView = {
        id: editingFilterId.value ?? '',
        name,
        roleId: props.roleId ?? null,
        logic: existing?.logic ?? logic.value,
        conditions: existing?.conditions ?? [],
        columns: props.viewTableSettings.columns,
        sort: props.viewTableSettings.sort ?? null,
        groupBy: props.viewTableSettings.groupBy ?? null,
        recordLinkField: props.viewTableSettings.recordLinkField ?? null,
      }
      const saved = await saveListView(props.collection, view)
      savedViews.value = [
        ...savedViews.value.filter((item) => item.id !== saved.id),
        saved,
      ].sort((a, b) => a.name.localeCompare(b.name))
      selectedFilterIdModel.value = saved.id
      editingFilterId.value = saved.id
      status.value = t('view.saved', 'View saved.')
      emit('viewSaved', saved)
      emit('viewSelected', saved)
    } catch (err) {
      error.value =
        err instanceof Error ? err.message : t('view.saveError', 'Failed to save list view.')
    } finally {
      saving.value = false
    }
    return
  }

  if (!showDesigner.value) {
    const selected = savedViews.value.find(
      (item) => item.id === selectedFilterIdModel.value,
    )
    if (!selected) {
      error.value = t('view.selectViewToSave', 'Select a view to save.')
      return
    }

    saving.value = true
    error.value = null
    status.value = null

    try {
      const saved = await saveListView(props.collection, {
        ...selected,
        columns: props.viewTableSettings.columns,
        sort: props.viewTableSettings.sort ?? null,
        groupBy: props.viewTableSettings.groupBy ?? null,
        recordLinkField: props.viewTableSettings.recordLinkField ?? null,
      })
      savedViews.value = [
        ...savedViews.value.filter((item) => item.id !== saved.id),
        saved,
      ].sort((a, b) => a.name.localeCompare(b.name))
      status.value = t('view.columnsSaved', 'View columns saved.')
      emit('viewSaved', saved)
      emit('viewSelected', saved)
    } catch (err) {
      error.value =
        err instanceof Error ? err.message : t('view.saveError', 'Failed to save list view.')
    } finally {
      saving.value = false
    }
    return
  }

  const name = filterName.value.trim()
  if (!name) {
    error.value = t('view.enterName', 'Enter view name before saving.')
    return
  }
  if (conditions.value.length === 0 && !props.setupMode) {
    error.value = t('view.dragAtLeastOne', 'Drag at least one field into the view.')
    return
  }

  saving.value = true
  error.value = null
  status.value = null

  try {
    const view: SavedListView = {
      id: editingFilterId.value ?? '',
      name,
      roleId: props.roleId ?? null,
      logic: logic.value,
      conditions: conditions.value.map((condition) => ({
        id: condition.id,
        field: condition.field,
        operator: condition.operator,
        // Keep empty selects as null — normalizeConditionValue used to turn null into 0.
        value: isEmptyFilterValue(condition.value)
          ? null
          : normalizeConditionValue(condition),
        ...(condition.type ? { type: condition.type } : {}),
        ...(persistedConditionLabel(condition)
          ? { label: persistedConditionLabel(condition)! }
          : {}),
        ...(condition.userVisible === false ? { userVisible: false } : {}),
        ...(condition.required === true ? { required: true } : {}),
        ...(condition.fieldWidth && condition.fieldWidth !== DEFAULT_FILTER_FIELD_WIDTH
          ? { fieldWidth: resolveConditionFieldWidth(condition.fieldWidth) }
          : {}),
        ...(condition.relatedList ? { relatedList: condition.relatedList } : {}),
      })),
      columns: props.viewTableSettings?.columns ?? [],
      sort: props.viewTableSettings?.sort ?? null,
      groupBy: props.viewTableSettings?.groupBy ?? null,
      recordLinkField: props.viewTableSettings?.recordLinkField ?? null,
    }

    const saved = await saveListView(props.collection, view)
    savedViews.value = [
      ...savedViews.value.filter((item) => item.id !== saved.id),
      saved,
    ].sort((a, b) => a.name.localeCompare(b.name))
    selectedFilterIdModel.value = saved.id
    editingFilterId.value = saved.id
    status.value = t('view.saved', 'View saved.')
    emit('viewSaved', saved)
    emit('viewSelected', saved)
    emitCurrentFilterConditions(saved)
  } catch (err) {
    error.value =
      err instanceof Error ? err.message : t('view.saveError', 'Failed to save list view.')
  } finally {
    saving.value = false
  }
}

function selectSavedFilter(filterId: string): void {
  selectedFilterIdModel.value = filterId
  if (filterId === ALL_RECORDS_FILTER_ID) {
    emit('viewSelected', ALL_RECORDS_FILTER)
    emitCurrentFilterConditions(ALL_RECORDS_FILTER)
    if (props.showBuilder !== false) {
      clearBuilder()
      showDesigner.value = false
    }
    return
  }
  if (filterId === RECENTLY_VIEWED_FILTER_ID) {
    emit('viewSelected', RECENTLY_VIEWED_FILTER)
    emitCurrentFilterConditions(RECENTLY_VIEWED_FILTER)
    if (props.showBuilder !== false) {
      clearBuilder()
      showDesigner.value = false
    }
    return
  }
  const view = savedViews.value.find((item) => item.id === filterId)
  emit('viewSelected', view ?? null)
  if (props.showBuilder !== false && showDesigner.value && view) {
    loadViewIntoDesigner(view)
  } else {
    emitCurrentFilterConditions(view ?? null)
  }
}

function loadViewIntoDesigner(view: SavedListView): void {
  editingFilterId.value = view.id
  filterName.value = view.name
  logic.value = view.logic
  void hydrateDesignerConditions(view.conditions)
  emitCurrentFilterConditions(view)
}

async function hydrateDesignerConditions(
  source: ListFilterCondition[],
): Promise<void> {
  // Prefetch related-list field metadata so nested M2O labels/components resolve.
  for (const condition of source) {
    const related = condition.relatedList
    if (!related?.collection) continue
    const option = relatedListOptions.value.find(
      (item) =>
        item.relatedCollection === related.collection
        && item.parentField === related.parentField,
    ) ?? relatedListOptions.value.find(
      (item) => item.relatedCollection === related.collection,
    )
    if (!option) continue
    if (
      selectedRelatedListId.value !== option.id
      || !relatedListFields.value.length
    ) {
      await selectRelatedList(option.id)
    }
  }

  const resolvedFields = await Promise.all(
    source.map((condition) => resolveDesignerFieldMeta(condition)),
  )
  conditions.value = source.map((condition, index) => {
    const field = resolvedFields[index]
    const relatedList = condition.relatedList
    const defaultLabel = resolveListFilterConditionDefaultLabel(
      { field: condition.field, relatedList },
      field?.label ?? condition.field,
    )
    return {
      ...condition,
      label: resolveListFilterConditionLabel(condition, field?.label ?? condition.field),
      defaultLabel,
      type: field?.type ?? condition.type ?? 'string',
      component: field?.component ?? 'InputText',
      relatedCollection: field?.relatedCollection,
      ...(relatedList ? { relatedList } : {}),
      userVisible: condition.userVisible !== false,
      required: condition.required === true,
      fieldWidth: resolveConditionFieldWidth(condition.fieldWidth),
      value:
        condition.value === null || condition.value === undefined
          ? ''
          : condition.value,
    }
  })
  syncDateValueModes(conditions.value)
  void syncRuntimeFieldMetadata(
    conditions.value.map((condition, index) => ({
      field: condition.field,
      label: condition.label,
      type: condition.type,
      component: condition.component,
      relatedCollection: condition.relatedCollection,
      relatedList: condition.relatedList,
      schemaCollection: resolvedFields[index]?.schemaCollection,
    })),
  )
  void syncAutoCompleteSelections(conditions.value)
}

function editSelectedFilter(): void {
  if (props.showBuilder === false) return
  if (isVirtualSelectedView.value || isSetupPredefinedView.value) return
  const view = savedViews.value.find(
    (item) => item.id === selectedFilterIdModel.value,
  )
  if (!view) return

  showDesigner.value = true
  loadViewIntoDesigner(view)
}

function deleteSelectedFilter(): void {
  const filterId = editingFilterId.value ?? selectedFilterIdModel.value
  if (!filterId || isPredefinedListViewId(filterId)) return
  const view = savedViews.value.find(
    (item) => item.id === filterId,
  )
  if (!view) return

  setTimeout(() => {
    confirm.require({
      message: t('view.deleteConfirm', 'Delete view "{name}"?', { name: view.name }),
      header: t('datatable.confirmDeleteHeader', 'Confirm Delete'),
      rejectProps: {
        label: t('common.cancel', 'Cancel'),
        severity: 'secondary',
        text: true,
      },
      acceptProps: {
        label: t('common.delete', 'Delete'),
        severity: 'danger',
      },
      accept: () => {
        void deleteViewConfirmed(view)
      },
    })
  }, 0)
}

async function deleteViewConfirmed(view: SavedListView): Promise<void> {
  saving.value = true
  error.value = null
  status.value = null

  try {
    await deleteListView(props.collection, view.id)
    savedViews.value = savedViews.value.filter((item) => item.id !== view.id)
    selectedFilterIdModel.value = ALL_RECORDS_FILTER_ID

    if (filterName.value === view.name) {
      clearBuilder()
      showDesigner.value = false
    }

    status.value = t('view.deleted', 'View deleted.')
    emit('viewSelected', null)
  } catch (err) {
    error.value =
      err instanceof Error ? err.message : t('view.deleteError', 'Failed to delete list view.')
  } finally {
    saving.value = false
  }
}

function isDateCondition(condition: FilterConditionDraft): boolean {
  return isDateComponent(condition.component)
}

function isLocationCondition(condition: FilterConditionDraft): boolean {
  return isLocationLookupFilterField(condition)
}

function locationValueMode(condition: FilterConditionDraft): 'fixed' | 'session' {
  return isCurrentLocationFilterValue(condition.value) ? 'session' : 'fixed'
}

function setLocationValueMode(
  condition: FilterConditionDraft,
  mode: 'fixed' | 'session',
): void {
  if (mode === 'session') {
    condition.value = DYNAMIC_FILTER_TOKEN_CURRENT_LOCATION
    autoCompleteSelections[condition.id] = null
    return
  }
  if (isCurrentLocationFilterValue(condition.value)) {
    condition.value = null
  }
}

function isUserCondition(condition: FilterConditionDraft): boolean {
  return isUserLookupFilterField(condition)
}

function userValueMode(condition: FilterConditionDraft): 'fixed' | 'session' {
  return isCurrentUserFilterValue(condition.value) ? 'session' : 'fixed'
}

function setUserValueMode(
  condition: FilterConditionDraft,
  mode: 'fixed' | 'session',
): void {
  if (mode === 'session') {
    condition.value = DYNAMIC_FILTER_TOKEN_CURRENT_USER
    autoCompleteSelections[condition.id] = null
    return
  }
  if (isCurrentUserFilterValue(condition.value)) {
    condition.value = null
  }
}

function dateValueMode(condition: FilterConditionDraft): 'fixed' | 'relative' {
  return dateValueModes[condition.id] ??
    (isDynamicFilterValue(condition.value) ? 'relative' : 'fixed')
}

function setDateValueMode(
  condition: FilterConditionDraft,
  mode: 'fixed' | 'relative',
): void {
  dateValueModes[condition.id] = mode
  if (mode === 'relative') {
    condition.value = isDynamicFilterValue(condition.value)
      ? condition.value
      : DYNAMIC_FILTER_TOKEN_TODAY
    return
  }

  const resolved = resolveDynamicFilterValue(condition.value)
  condition.value = resolved instanceof Date ? resolved : new Date()
}

function syncDateValueModes(items: FilterConditionDraft[]): void {
  for (const id of Object.keys(dateValueModes)) {
    if (!items.some((item) => item.id === id)) {
      delete dateValueModes[id]
    }
  }

  for (const condition of items) {
    if (!isDateCondition(condition)) continue
    dateValueModes[condition.id] = isDynamicFilterValue(condition.value)
      ? 'relative'
      : 'fixed'
  }
}

function defaultConditionValue(field: FilterableField): unknown {
  switch (field.component) {
    case 'InputNumber':
      return null
    case 'Checkbox':
    case 'ToggleSwitch':
      // Prefer registry options.default (e.g. is_new → true). Hardcoding false
      // made Unread-style filters persist the opposite of the field semantics.
      if (typeof field.defaultValue === 'boolean') return field.defaultValue
      return false
    case 'DatePicker':
    case 'Calendar':
      return null
    case 'Select':
    case 'Dropdown':
    case 'AutoComplete':
      return null
    default:
      return ''
  }
}

function conditionComponent(condition: FilterConditionDraft) {
  const key = conditionRuntimeKey(condition)
  return resolvePrimeVueComponent(
    resolveFilterValueComponent(
      condition.component,
      runtimeFieldProps[key],
    ),
  )
}

function conditionComponentProps(
  condition: FilterConditionDraft,
): Record<string, unknown> {
  const key = conditionRuntimeKey(condition)
  return filterConditionComponentProps(
    { field: key, component: condition.component },
    runtimeFieldProps,
  )
}

function relatedListRecordsField(option: RelatedListFilterOption): FilterableField {
  return {
    field: RELATED_LIST_RECORDS_FIELD,
    label: t('filter.relatedRecords', 'Records'),
    type: 'boolean',
    component: 'InputText',
    relatedList: toListFilterRelatedListRef(option),
  }
}

function conditionOperatorOptions(condition: FilterConditionDraft) {
  return isRelatedListExistenceCondition(condition)
    ? RELATED_LIST_EXISTENCE_OPTIONS
    : CONDITION_OPTIONS
}

function isNoValueOperator(condition: FilterConditionDraft): boolean {
  return (
    condition.operator === '_null'
    || condition.operator === '_nnull'
    || isRelatedListExistenceCondition(condition)
  )
}

function isAutoCompleteCondition(condition: FilterConditionDraft): boolean {
  return isAutoCompleteFilterComponent(condition.component)
}

function conditionStringValue(condition: FilterConditionDraft): string {
  if (condition.value === null || condition.value === undefined) return ''
  return String(condition.value)
}

async function syncRuntimeFieldMetadata(
  nextFields: FilterableField[],
): Promise<void> {
  for (const field of nextFields) {
    const key = fieldRuntimeKey(field)
    const owningCollection =
      field.relatedList?.collection?.trim() || props.collection
    let metadataCollection =
      field.schemaCollection?.trim() || owningCollection
    let metadataField = leafFilterFieldName(field.field) || field.field
    if (field.field.includes('.') && !field.schemaCollection?.trim()) {
      const parts = field.field.split('.').filter(Boolean)
      const root = parts[0]!
      const rootMeta = nextFields.find(
        (item) => item.field === root && item.relatedCollection,
      )
      if (rootMeta?.relatedCollection) {
        metadataCollection = rootMeta.relatedCollection
      }
    }
    try {
      const metadata = await fetchFieldRuntimeMetadata(
        metadataCollection,
        metadataField,
        field.component,
      )
      runtimeFieldProps[key] = metadata.props
      autoCompleteTemplates[key] = metadata.template
    } catch {
      runtimeFieldProps[key] = {}
    }
  }
}

async function searchAutoCompleteOptions(
  condition: FilterConditionDraft,
  event: { query?: string },
): Promise<void> {
  if (!condition.relatedCollection) {
    autoCompleteSuggestions[condition.id] = []
    return
  }

  const key = conditionRuntimeKey(condition)
  try {
    let scopeFilter: Record<string, unknown> | undefined
    if (condition.relatedList?.collection) {
      const siblings = conditions.value
        .filter(
          (item) =>
            item.id !== condition.id
            && sameRelatedListScope(item.relatedList, condition.relatedList)
            && item.field !== condition.field,
        )
        .map((item) => ({
          field: item.field,
          operator: item.operator,
          type: item.type,
          value: item.value,
        }))
      const allowedIds = await resolveRelatedListCascadeAllowedIds({
        siblingCollection: condition.relatedList.collection,
        targetField: condition.field,
        siblingConditions: siblings,
      })
      if (allowedIds && allowedIds.length === 0) {
        autoCompleteSuggestions[condition.id] = []
        return
      }
      if (allowedIds) {
        scopeFilter = { id: { _in: allowedIds } }
      }
    }

    autoCompleteSuggestions[condition.id] = await searchRelatedCollectionOptions(
      condition.relatedCollection,
      event.query ?? '',
      autoCompleteTemplates[key],
      null,
      scopeFilter ? { filter: scopeFilter } : undefined,
    )
  } catch {
    autoCompleteSuggestions[condition.id] = []
  }
}

function updateAutoCompleteValue(
  condition: FilterConditionDraft,
  value: SelectOption | null,
): void {
  autoCompleteSelections[condition.id] = value
  condition.value = value?.value ?? null
}

async function syncAutoCompleteSelections(
  items: FilterConditionDraft[],
): Promise<void> {
  for (const condition of items.filter(isAutoCompleteCondition)) {
    const value = condition.value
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
      autoCompleteTemplates[conditionRuntimeKey(condition)],
    )
    autoCompleteSelections[condition.id] = option
  }
}
</script>

<template>
  <section
    class="rounded-lg"
    :class="[
      setupMode || props.showBuilder === false
        ? 'list-view-filter-shell bg-transparent'
        : 'mt-6 border border-line bg-panel p-4',
      setupTabsMode ? 'list-view-filter-shell--tabs flex min-h-0 flex-1 flex-col gap-1' : '',
    ]"
  >
    <div
      v-if="(props.showBuilder === true || loading) && !setupMode"
      class="flex items-center justify-between gap-3"
    >
      <div v-if="props.showBuilder === true">
        <h2 class="m-0 text-base">{{ t('view.listViews', 'List views') }}</h2>
        <p class="mt-1 mb-0 text-muted-color text-[0.85rem]">
          {{ t('view.hint', 'Drag fields into conditions, save them as a view, then choose one for this list.') }}
        </p>
      </div>
      <ProgressSpinner
        v-if="loading"
        class="w-7 h-7"
        stroke-width="4"
      />
    </div>

    <div
      v-else-if="loading && setupMode"
      class="page-loading mb-3"
    >
      <ProgressSpinner stroke-width="4" />
    </div>

    <Message
      v-if="error"
      severity="error"
      :closable="false"
    >
      {{ error }}
    </Message>
    <Message
      v-else-if="status"
      severity="info"
      :closable="false"
    >
      {{ status }}
    </Message>
    <div
      v-if="setupMode"
      class="list-view-toolbar flex w-full items-end flex-wrap gap-1.5 mt-0"
    >
      <div class="list-view-toolbar__field flex flex-col gap-[0.2rem]">
        <label class="list-view-toolbar__label">
          {{ t('layoutRole.layoutName', 'Layout name') }}
        </label>
        <InputText
          v-model="filterName"
          class="list-view-toolbar__control"
          :disabled="loading || isSetupPredefinedView"
        />
      </div>
      <div class="list-view-toolbar__field flex flex-col gap-[0.2rem]">
        <label class="list-view-toolbar__label">
          {{ t('layoutRole.role', 'Role') }}
        </label>
        <Select
          :model-value="roleIdToSelectValue(roleId)"
          :options="roleSelectOptions"
          option-label="label"
          option-value="value"
          class="list-view-toolbar__control"
          :disabled="loading"
          @update:model-value="emit('update:roleId', selectValueToRoleId($event))"
        />
      </div>
      <div class="ml-auto flex flex-wrap items-center gap-1.5 pb-[1px]">
        <Button
          :label="setupSaveLabel"
          icon="pi pi-save"
          size="small"
          :loading="saving"
          :disabled="saving"
          @click="saveView"
        />
        <Button
          v-if="!isSetupPredefinedView"
          :label="t('view.deleteView', 'Delete view')"
          icon="pi pi-trash"
          size="small"
          severity="danger"
          outlined
          :disabled="!canDeleteSetupView || saving"
          @click="deleteSelectedFilter"
        />
      </div>
    </div>

    <div
      v-else
      class="flex items-center flex-wrap justify-start gap-3"
      :class="props.showBuilder === false ? 'mt-0' : 'mt-4'"
    >
      <div
        class="list-view-picker flex items-center gap-1"
        :class="{ 'list-view-picker--plain': props.showBuilder === false }"
      >
        <Select
          :model-value="selectedFilterIdModel ?? ''"
          :options="savedFilterOptions"
          option-label="label"
          option-value="value"
          :aria-label="t('view.listView', 'View')"
          :class="props.showBuilder === false ? 'list-view-picker__select' : 'min-w-[260px]'"
          @update:model-value="selectSavedFilter(String($event ?? ''))"
        />
        <Button
          :icon="isCurrentFilterPinned ? 'pi pi-bookmark-fill' : 'pi pi-bookmark'"
          size="small"
          text
          :disabled="!selectedFilterIdModel"
          :title="isCurrentFilterPinned
            ? t('view.unpinView', 'Unpin default view')
            : t('view.pinView', 'Pin as default view for this collection')"
          @click="togglePinFilter"
        />
      </div>
      <div
        v-if="props.showBuilder !== false"
        class="flex flex-wrap gap-2"
      >
        <Button
          v-if="showDesigner || canEditSelectedFilter"
          :label="filterDesignerButtonLabel"
          size="small"
          :text="showDesigner"
          @click="toggleFilterDesigner"
        />
        <Button
          :label="t('view.newView', 'New view')"
          size="small"
          text
          @click="openNewView"
        />
        <Button
          :label="t('view.deleteView', 'Delete view')"
          size="small"
          severity="danger"
          text
          :disabled="!canEditSelectedFilter || saving"
          @click="deleteSelectedFilter"
        />
        <Button
          :label="t('view.saveView', 'Save view')"
          size="small"
          :loading="saving"
          :disabled="saving"
          @click="saveView"
        />
      </div>
    </div>

    <Tabs
      v-if="setupTabsMode"
      :value="setupTab"
      class="list-view-setup-tabs shrink-0"
      @update:value="emit('update:setupTab', $event as 'fields' | 'filter' | 'barcode')"
    >
      <TabList>
        <Tab value="fields">{{ t('tableSettings.tabFields', 'Fields') }}</Tab>
        <Tab
          v-if="!isSetupPredefinedView"
          value="filter"
        >
          {{ t('datatable.filter', 'Filter') }}
        </Tab>
        <Tab value="barcode">{{ t('tableSettings.barcodeScan', 'Barcode scan') }}</Tab>
      </TabList>
    </Tabs>

    <div
      v-if="setupTabsMode"
      v-show="setupTab !== 'filter'"
      class="list-view-setup-tabs__pane flex min-h-0 flex-1 flex-col"
    >
      <slot />
    </div>

    <div
      v-if="props.showBuilder !== false && !isSetupPredefinedView && (setupMode || showDesigner)"
      v-show="!setupTabsMode || setupTab === 'filter'"
      class="list-filter-panel"
      :class="{
        'list-filter-panel--collapsed': setupMode && !setupTabsMode && filterPanelCollapsed,
        'list-filter-panel--tab flex min-h-0 flex-1 flex-col': setupTabsMode,
      }"
    >
      <button
        v-if="setupMode && !setupTabsMode"
        type="button"
        class="list-filter-panel__header"
        :aria-expanded="!filterPanelCollapsed"
        @click="onSetupFilterPanelToggle(!filterPanelCollapsed)"
      >
        <span class="list-filter-panel__title">{{ t('datatable.filter', 'Filter') }}</span>
        <i
          class="pi text-[0.75rem]"
          :class="filterPanelCollapsed ? 'pi-chevron-down' : 'pi-chevron-up'"
          aria-hidden="true"
        />
      </button>

      <Splitter
        v-if="!setupMode || (setupTabsMode ? setupTab === 'filter' && showDesigner : showDesigner && !filterPanelCollapsed)"
        class="list-filter-designer"
        :class="setupMode ? 'list-filter-panel__body' : 'mt-3'"
        layout="horizontal"
        state-key="crm.tableFilter.fieldsSplitter"
        state-storage="local"
      >
        <SplitterPanel
          :size="28"
          :min-size="16"
          class="list-filter-designer__split-pane min-h-0 min-w-0"
        >
        <aside class="list-filter-designer__panel flex h-full min-h-0 flex-col">
          <SelectButton
            v-model="paletteTab"
            :options="paletteTabOptions"
            option-label="label"
            option-value="value"
            :allow-empty="false"
            class="list-filter-designer__tabs mb-2.5 shrink-0"
            :aria-label="t('filter.palette', 'Filter fields')"
          />

          <template v-if="paletteTab === 'relatedLists'">
            <div
              v-if="!relatedListOptions.length"
              class="text-[0.8rem] text-surface-500 px-0.5 mb-2"
            >
              {{ t('filter.noRelatedLists', 'No related lists configured for this object.') }}
            </div>
            <template v-else>
              <label
                for="filter-related-list"
                class="list-view-toolbar__label mb-1"
              >
                {{ t('filter.relatedList', 'Related list') }}
              </label>
              <Select
                id="filter-related-list"
                :model-value="selectedRelatedListId"
                :options="relatedListOptions"
                option-label="label"
                option-value="id"
                fluid
                class="mb-2.5 shrink-0"
                :placeholder="t('filter.selectRelatedList', 'Select related list')"
                @update:model-value="selectRelatedList(String($event ?? ''))"
              />
            </template>
          </template>

          <h3
            v-if="paletteTab === 'fields'"
            class="list-filter-designer__title m-0 mb-2.5 shrink-0"
          >
            {{ t('filter.fields', 'Fields') }}
          </h3>
          <VueDraggableNext
            v-if="paletteTab === 'relatedLists' && selectedRelatedList"
            :list="draggableFields"
            :group="{ name: 'filter-fields', pull: 'clone', put: false }"
            :sort="false"
            :clone="cloneField"
            item-key="id"
            v-bind="DIALOG_SORTABLE_ATTRS"
            class="flex flex-col gap-1.5 mb-2 shrink-0 select-none"
            @start="onFilterDragStart"
            @end="onFilterDragEnd"
          >
            <div
              v-for="field in draggableFields"
              :key="field.id"
              class="list-filter-designer__field flex items-center justify-between gap-2 cursor-grab select-none active:cursor-grabbing"
            >
              <span class="text-[0.85rem] font-medium truncate">{{ field.label }}</span>
              <small class="list-filter-designer__meta shrink-0">{{ field.type }}</small>
            </div>
          </VueDraggableNext>
          <RelatedFieldTreePanel
            v-if="paletteTab === 'fields'"
            :collection="collection"
            :show-breadcrumbs="false"
            :selectable="false"
            filterable-only
            draggable
            fill
            class="min-h-0 flex-1"
            @add="addFilterFieldFromTreeNode($event)"
            @drag-start="onPaletteTreeDragStart($event)"
            @drag-end="onPaletteTreeDragEnd"
          />
          <RelatedFieldTreePanel
            v-else-if="paletteTab === 'relatedLists' && selectedRelatedList"
            :collection="selectedRelatedList.relatedCollection"
            :show-breadcrumbs="false"
            :selectable="false"
            filterable-only
            draggable
            fill
            class="min-h-0 flex-1"
            @add="addFilterFieldFromTreeNode($event, relatedListPaletteRef)"
            @drag-start="onPaletteTreeDragStart($event, relatedListPaletteRef)"
            @drag-end="onPaletteTreeDragEnd"
          />
        </aside>
        </SplitterPanel>

        <SplitterPanel
          :size="72"
          :min-size="36"
          class="list-filter-designer__split-pane min-h-0 min-w-0"
        >
        <section class="list-filter-designer__panel h-full min-h-0 min-w-0">
          <div
            v-if="!setupMode"
            class="grid gap-[0.35rem] mb-[0.55rem]"
          >
            <label for="filter-name" class="list-view-toolbar__label">{{ t('view.viewName', 'View name') }}</label>
            <InputText
              id="filter-name"
              v-model="filterName"
              :placeholder="t('filter.nameExample', 'e.g. Active patients')"
              fluid
            />
          </div>

          <div class="grid gap-[0.35rem] mb-[0.55rem]">
            <label for="filter-logic" class="list-view-toolbar__label">{{ t('filter.logic', 'Logic') }}</label>
            <Select
              id="filter-logic"
              v-model="logic"
              :options="LOGIC_OPTIONS"
              option-label="label"
              option-value="value"
              fluid
            />
          </div>

          <div
            class="relative rounded-lg border-2 border-dashed min-h-[10rem] transition-colors"
            :class="conditions.length === 0
              ? 'border-primary-300 bg-primary-50/40'
              : 'border-line bg-canvas/50'"
            @dragover="onPaletteDragOver"
            @drop="onPaletteDrop"
          >
            <p
              v-if="conditions.length === 0"
              class="pointer-events-none absolute inset-0 flex items-center justify-center px-4 text-center text-[0.9rem] font-medium text-primary-700"
            >
              {{ t('view.dragFieldsHere', 'Drag fields here to build a view.') }}
            </p>

            <VueDraggableNext
              v-model="conditions"
              :group="{ name: 'filter-fields', pull: false, put: true }"
              item-key="id"
              handle=".list-filter-condition__drag"
              v-bind="DIALOG_SORTABLE_ATTRS"
              class="list-filter-conditions flex flex-col gap-[0.25rem] min-h-[10rem] p-2"
              :style="{ '--filter-field-name-width': conditionFieldNameWidth }"
              @start="onFilterDragStart"
              @end="onFilterDragEnd"
            >
              <div
                v-for="(condition, index) in conditions"
                :key="condition.id"
                class="list-filter-condition rounded-md border border-line bg-panel"
              >
                <button
                  type="button"
                  class="list-filter-condition__drag inline-flex shrink-0 items-center justify-center border-0 bg-transparent px-0.5 py-0.5 text-surface-300 cursor-grab select-none tracking-[-0.15em] leading-none active:cursor-grabbing"
                  :aria-label="t('filter.reorderCondition', 'Drag to reorder')"
                >
                  <span aria-hidden="true">⠿</span>
                </button>
                <InputText
                  v-model="condition.label"
                  class="list-filter-condition__field shrink-0"
                  size="small"
                  :placeholder="condition.defaultLabel"
                  :title="condition.defaultLabel"
                  :aria-label="t('filter.conditionLabel', 'Label')"
                  @blur="restoreConditionLabel(condition)"
                />
                <code
                  class="list-filter-condition__name"
                  :title="condition.field"
                  :aria-label="t('filter.conditionFieldName', 'Field name')"
                >{{ condition.field }}</code>
                <Select
                  v-model="condition.operator"
                  class="list-filter-condition__operator shrink-0"
                  :options="conditionOperatorOptions(condition)"
                  option-label="label"
                  option-value="value"
                  size="small"
                  :aria-label="t('filter.operator', 'Operator')"
                />
                <div class="list-filter-condition__value flex min-w-0 items-center gap-1">
                  <InputText
                    v-if="isNoValueOperator(condition)"
                    model-value=""
                    disabled
                    :placeholder="t('filter.value', 'Value')"
                    size="small"
                    class="w-full"
                  />
                  <template v-else-if="isDateCondition(condition)">
                    <Select
                      :model-value="dateValueMode(condition)"
                      class="list-filter-condition__date-mode"
                      :options="dateValueModeOptions"
                      option-label="label"
                      option-value="value"
                      size="small"
                      :aria-label="t('filter.value', 'Value')"
                      @update:model-value="setDateValueMode(condition, $event as 'fixed' | 'relative')"
                    />
                    <Select
                      v-if="dateValueMode(condition) === 'relative'"
                      :model-value="String(condition.value ?? '')"
                      class="min-w-0 flex-1"
                      :options="dynamicDateValueOptions"
                      option-label="label"
                      option-value="value"
                      size="small"
                      @update:model-value="condition.value = $event"
                    />
                    <component
                      :is="conditionComponent(condition)"
                      v-else
                      v-model="condition.value"
                      class="min-w-0 flex-1"
                      v-bind="conditionComponentProps(condition)"
                    />
                  </template>
                  <template v-else-if="isLocationCondition(condition)">
                    <Select
                      :model-value="locationValueMode(condition)"
                      class="list-filter-condition__date-mode"
                      :options="locationValueModeOptions"
                      option-label="label"
                      option-value="value"
                      size="small"
                      :aria-label="t('filter.value', 'Value')"
                      @update:model-value="setLocationValueMode(condition, $event as 'fixed' | 'session')"
                    />
                    <InputText
                      v-if="locationValueMode(condition) === 'session'"
                      :model-value="t('view.dynamicValue.sessionLocationToken', '$CURRENT_LOCATION')"
                      class="min-w-[9.5rem] flex-1"
                      size="small"
                      disabled
                    />
                    <component
                      :is="conditionComponent(condition)"
                      v-else-if="
                        conditionComponent(condition) &&
                        !isAutoCompleteCondition(condition)
                      "
                      v-model="condition.value"
                      class="min-w-0 flex-1"
                      v-bind="conditionComponentProps(condition)"
                    />
                    <component
                      :is="conditionComponent(condition)"
                      v-else-if="conditionComponent(condition)"
                      class="min-w-0 flex-1"
                      :model-value="autoCompleteSelections[condition.id]"
                      :suggestions="autoCompleteSuggestions[condition.id] ?? []"
                      v-bind="conditionComponentProps(condition)"
                      @update:model-value="updateAutoCompleteValue(condition, $event)"
                      @complete="searchAutoCompleteOptions(condition, $event)"
                    />
                  </template>
                  <template v-else-if="isUserCondition(condition)">
                    <Select
                      :model-value="userValueMode(condition)"
                      class="list-filter-condition__date-mode shrink-0"
                      :options="userValueModeOptions"
                      option-label="label"
                      option-value="value"
                      size="small"
                      :aria-label="t('filter.value', 'Value')"
                      @update:model-value="setUserValueMode(condition, $event as 'fixed' | 'session')"
                    />
                    <InputText
                      v-if="userValueMode(condition) === 'session'"
                      :model-value="t('view.dynamicValue.sessionUserToken', '$CURRENT_USER')"
                      class="min-w-0 flex-1"
                      size="small"
                      disabled
                    />
                    <component
                      :is="conditionComponent(condition)"
                      v-else-if="
                        conditionComponent(condition) &&
                        !isAutoCompleteCondition(condition)
                      "
                      v-model="condition.value"
                      class="min-w-0 flex-1"
                      v-bind="conditionComponentProps(condition)"
                    />
                    <component
                      :is="conditionComponent(condition)"
                      v-else-if="conditionComponent(condition)"
                      class="min-w-0 flex-1"
                      :model-value="autoCompleteSelections[condition.id]"
                      :suggestions="autoCompleteSuggestions[condition.id] ?? []"
                      v-bind="conditionComponentProps(condition)"
                      @update:model-value="updateAutoCompleteValue(condition, $event)"
                      @complete="searchAutoCompleteOptions(condition, $event)"
                    />
                  </template>
                  <component
                    v-else-if="
                      conditionComponent(condition) &&
                      !isAutoCompleteCondition(condition)
                    "
                    :is="conditionComponent(condition)"
                    v-model="condition.value"
                    class="w-full"
                    v-bind="conditionComponentProps(condition)"
                  />
                  <component
                    :is="conditionComponent(condition)"
                    v-else-if="conditionComponent(condition)"
                    class="w-full"
                    :model-value="autoCompleteSelections[condition.id]"
                    :suggestions="autoCompleteSuggestions[condition.id] ?? []"
                    v-bind="conditionComponentProps(condition)"
                    @update:model-value="updateAutoCompleteValue(condition, $event)"
                    @complete="searchAutoCompleteOptions(condition, $event)"
                  />
                  <InputText
                    v-else
                    class="w-full"
                    :model-value="conditionStringValue(condition)"
                    :placeholder="t('filter.value', 'Value')"
                    @update:model-value="condition.value = $event"
                  />
                </div>
                <div class="list-filter-condition__actions">
                <label
                  class="list-filter-condition__meta inline-flex shrink-0 items-center gap-1 text-[0.75rem] text-surface-600"
                  :title="t('filter.userVisible', 'Visible to users')"
                >
                  <ToggleSwitch v-model="condition.userVisible" :disabled="condition.required === true" />
                  <span class="list-filter-condition__meta-label">{{ t('filter.userVisible', 'Visible') }}</span>
                </label>
                <label
                  class="list-filter-condition__meta inline-flex shrink-0 items-center gap-1 text-[0.75rem] text-surface-600"
                  :title="t('filter.requiredHint', 'Do not show results until this filter has a value')"
                >
                  <ToggleSwitch
                    :model-value="condition.required === true"
                    @update:model-value="setConditionRequired(condition, $event === true)"
                  />
                  <span class="list-filter-condition__meta-label">{{ t('filter.required', 'Required') }}</span>
                </label>
                <label
                  class="list-filter-condition__meta inline-flex shrink-0 items-center gap-1 text-[0.75rem] text-surface-600"
                  :title="t('filter.fieldWidth', 'Field width')"
                >
                  <InputNumber
                    v-model="condition.fieldWidth"
                    :min="1"
                    :max="12"
                    size="small"
                    show-buttons
                    button-layout="horizontal"
                    :input-style="{ width: '1.75rem' }"
                  />
                  <span class="text-muted-color">/12</span>
                </label>
                <Button
                  icon="pi pi-times"
                  size="small"
                  severity="danger"
                  text
                  rounded
                  class="shrink-0"
                  :aria-label="t('common.remove', 'Remove')"
                  @click="removeCondition(index)"
                />
                </div>
              </div>
            </VueDraggableNext>
          </div>

          <div class="flex items-center gap-3 mt-3">
            <Button
              :label="t('common.clear', 'Clear')"
              size="small"
              severity="secondary"
              text
              @click="clearBuilder"
            />
          </div>
        </section>
        </SplitterPanel>
      </Splitter>
    </div>
  </section>
</template>

<style scoped>
.list-view-filter-shell {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  flex-shrink: 0;
  width: auto;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
}

.list-view-filter-shell--tabs {
  flex: 1 1 auto;
  flex-shrink: 1;
  min-height: 0;
  width: 100%;
  height: 100%;
}

/* Salesforce-style list view name: bold label, no chrome. */
.list-view-picker--plain :deep(.p-select),
.list-view-picker--plain :deep(.p-select.p-variant-filled),
.list-view-picker--plain :deep(.p-select .p-select-label) {
  background: transparent;
  border: 0;
  box-shadow: none;
  color: var(--app-text, var(--p-text-color));
}

.list-view-picker--plain :deep(.p-select) {
  min-width: 0;
  padding-inline: 0.15rem;
}

.list-view-picker--plain :deep(.p-select:not(.p-disabled):hover),
.list-view-picker--plain :deep(.p-select.p-focus) {
  background: var(--app-hover, var(--p-content-hover-background));
  border: 0;
  box-shadow: none;
}

.list-view-picker--plain :deep(.p-select-label) {
  font-size: 1.35rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  line-height: 1.2;
  padding-block: 0.15rem;
  padding-inline: 0.1rem 0.2rem;
}

.list-view-picker--plain :deep(.p-select-dropdown) {
  color: var(--app-text-muted, var(--p-text-muted-color));
  width: 1.65rem;
}

.list-view-picker--plain :deep(.p-select-dropdown-icon) {
  font-size: 0.95rem;
}

.list-view-picker--plain :deep(.p-button) {
  color: var(--app-text-muted, var(--p-text-muted-color));
}

.list-view-toolbar {
  width: 100%;
  box-sizing: border-box;
  background: var(--app-canvas, var(--p-content-background));
  border: 1px solid var(--app-border, var(--p-content-border-color));
  border-radius: 8px;
  padding: 0.4rem 0.5rem;
  font-family: Inter, system-ui, sans-serif;
  color: var(--app-text, var(--p-text-color));
}

.list-view-toolbar__field {
  min-width: 0;
}

.list-view-toolbar__control {
  width: 11rem;
  min-width: 0;
}

.list-view-toolbar__label {
  margin: 0;
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1.25;
  color: var(--app-text-muted, var(--p-text-muted-color));
}

.list-filter-panel {
  width: 100%;
  box-sizing: border-box;
  margin-top: 0;
  border: 1px solid var(--app-border, var(--p-content-border-color));
  border-radius: 8px;
  background: var(--app-canvas, var(--p-content-background));
  font-family: Inter, system-ui, sans-serif;
  color: var(--app-text, var(--p-text-color));
}

.list-filter-panel__header {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin: 0;
  padding: 0.4rem 0.5rem;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  text-align: left;
}

.list-filter-panel__header:hover {
  background: var(--app-hover, var(--p-content-hover-background));
}

.list-filter-panel__title {
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--app-text, var(--p-text-color));
}

.list-filter-panel__body {
  padding: 0 0.5rem 0.5rem;
}

.list-filter-panel--collapsed .list-filter-panel__header {
  border-radius: 8px;
}

.list-view-setup-tabs :deep(.p-tablist) {
  background: transparent;
}

.list-view-setup-tabs :deep(.p-tab) {
  font-size: 1rem;
  padding: 0.5rem 0.85rem;
}

.list-filter-panel--tab {
  border: 0;
  background: transparent;
}

.list-filter-panel--tab .list-filter-panel__body,
.list-filter-panel--tab .list-filter-designer {
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
}

.list-filter-panel--tab .list-filter-designer {
  min-height: 0;
  flex: 1 1 auto;
}

.list-filter-panel--tab .list-filter-designer__panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.list-filter-panel--tab .list-filter-designer__panel > .related-field-picker {
  flex: 1 1 auto;
  min-height: 0;
}

.list-filter-designer {
  font-family: Inter, system-ui, sans-serif;
  color: var(--app-text, var(--p-text-color));
  min-height: 18rem;
  border: 0;
  background: transparent;
}

.list-filter-designer.p-splitter {
  border: 0;
  background: transparent;
}

.list-filter-designer :deep(.p-splitter-panel) {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.list-filter-designer__split-pane {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.list-filter-designer :deep(.p-splitter-gutter) {
  width: 6px;
  margin: 0 0.15rem;
  background: transparent;
  transition: background-color 0.12s;
}

.list-filter-designer :deep(.p-splitter-gutter:hover),
.list-filter-designer :deep(.p-splitter-gutter-resizing) {
  background: rgba(143, 163, 168, 0.45);
}

.list-filter-designer :deep(.p-splitter-gutter-handle) {
  height: 2.5rem;
  width: 3px;
  border-radius: 999px;
  background: var(--app-border, var(--p-content-border-color));
}

.list-filter-conditions {
  container-type: inline-size;
  overflow-x: auto;
}

.list-filter-designer__panel {
  border: 0;
  border-radius: 8px;
  background: var(--app-canvas, var(--p-content-background));
  padding: 0.75rem 0.65rem;
  min-height: 0;
  overflow: auto;
}

.list-filter-panel .list-filter-designer__panel {
  background: var(--app-panel, var(--p-content-background));
}

.list-filter-designer__tabs :deep(.p-selectbutton) {
  width: 100%;
}

.list-filter-designer__tabs :deep(.p-togglebutton),
.list-filter-designer__tabs :deep(.p-selectbutton-button) {
  flex: 1 1 0;
  justify-content: center;
  font-size: 0.75rem;
  padding: 0.35rem 0.4rem;
}

.list-filter-designer__title {
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--app-text, var(--p-text-color));
}

.list-filter-designer__field {
  padding: 0.4rem 0.5rem;
  border: 1px solid var(--app-border, var(--p-content-border-color));
  border-radius: 8px;
  background: var(--app-panel, var(--p-content-background));
}

.list-filter-designer__field:hover {
  background: var(--app-hover, var(--p-content-hover-background));
}

.list-filter-designer__meta {
  font-size: 0.75rem;
  color: var(--app-text-muted, var(--p-text-muted-color));
}

.list-filter-condition {
  display: grid;
  grid-template-columns:
    1.15rem
    minmax(7.25rem, 9.75rem)
    max-content
    minmax(6.75rem, 8.25rem)
    minmax(11.25rem, 1fr)
    auto;
  align-items: center;
  gap: 0.3rem 0.3rem;
  padding: 0.28rem 0.4rem;
}

.list-filter-condition__field {
  width: 100%;
  min-width: 0;
  max-width: none;
  color: var(--app-text, var(--p-text-color));
}

.list-filter-condition__name {
  min-width: var(--filter-field-name-width, max-content);
  color: var(--app-text-muted, var(--p-text-muted-color));
  font-size: 1rem;
  white-space: nowrap;
}

.list-filter-condition__operator {
  width: 100%;
}

.list-filter-condition__date-mode {
  width: 11.25rem;
  min-width: 7.5rem;
  max-width: 11.25rem;
  flex: 0 1 11.25rem;
}

.list-filter-condition__value {
  min-width: 0;
}

.list-filter-condition__actions {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.list-filter-condition__meta-label {
  display: none;
}

@container (max-width: 68rem) {
  .list-filter-condition {
    grid-template-columns:
      1.15rem
      minmax(7rem, 1fr)
      max-content
      minmax(6.5rem, 8.25rem)
      auto;
  }

  .list-filter-condition__value {
    grid-column: 2 / -1;
    grid-row: 2;
  }

  .list-filter-condition__actions {
    grid-column: 5;
    grid-row: 1;
    justify-content: flex-end;
  }
}

@container (max-width: 32rem) {
  .list-filter-condition__value,
  .list-filter-condition__actions {
    grid-column: 1 / -1;
  }
}
</style>

