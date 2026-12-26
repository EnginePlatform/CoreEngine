<script lang="ts">
export default {
  name: 'SetupRecordAutomationEditorDialog',
}
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useTranslation } from '@/core/translation'
import {
  fetchFlowTriggers,
  type GraphQlFlowTrigger,
} from '@/core/graphql/flowTriggersApi'
import { flowTriggerKeyFromWebhook } from '@/core/graphql/flowsProxy'
import type {
  EntityRecordAutomationActionDto,
  EntityRecordAutomationConditionDto,
  EntityRecordAutomationDto,
} from '@/core/graphql/recordAutomationsApi'
import {
  listFilterableFields,
  type FilterableField,
} from '@/modules/config/services/listFilterSettings'
import {
  fetchFieldRuntimeMetadata,
  fetchRelatedCollectionOptionById,
  getCachedRelations,
  searchRelatedCollectionOptions,
} from '@/modules/entities/services/collectionSchema'
import {
  filterConditionComponentProps,
  resolveFilterValueComponent,
  isAutoCompleteFilterComponent,
} from '@/core/listFilterUtils'
import { resolvePrimeVueComponent } from '@/core/primevue'
import { isAutomationExpressionValue } from '@/modules/config/utils/automationExpressionValue'
import { splitAutomationSetFieldPath } from '@/modules/config/services/automationSetFieldOptions'
import { relatedCollectionForCollectionField } from '@/core/relationHelpers'
import { createRelatedFieldTreeSession } from '@/core/relatedFieldTree'
import type { PrimeVueComponentType, RelationDefinition } from '@/interfaces'
import RelatedFieldPickerDialog from '../RelatedFieldPickerDialog.vue'

export type AutomationSetFieldRow = { field: string; value: string }

export type AutomationFieldOption = { label: string; value: string }

interface SelectOption {
  label: string
  value: string | number
}

interface ConditionFieldMeta {
  field: string
  type: string
  component: PrimeVueComponentType
  relatedCollection?: string
}

const props = defineProps<{
  visible: boolean
  rule: EntityRecordAutomationDto | null
  setFieldRows: AutomationSetFieldRow[]
  fieldOptions: AutomationFieldOption[]
  collection: string
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  apply: [
    payload: {
      rule: EntityRecordAutomationDto
      setFieldRows: AutomationSetFieldRow[]
    },
  ]
}>()

const { t } = useTranslation()

const DIALOG_SIZE_STORAGE_KEY = 'coreengine:automation-editor-dialog-size'
const DIALOG_MIN_WIDTH = 28 * 16
const DIALOG_MIN_HEIGHT = 22 * 16

interface AutomationDialogSize {
  width: number
  height: number
}

function viewportDialogLimit(): { maxWidth: number; maxHeight: number } {
  return {
    maxWidth: Math.max(DIALOG_MIN_WIDTH, Math.floor(window.innerWidth * 0.96)),
    maxHeight: Math.max(DIALOG_MIN_HEIGHT, Math.floor(window.innerHeight * 0.92)),
  }
}

function clampDialogSize(size: AutomationDialogSize): AutomationDialogSize {
  const limit = viewportDialogLimit()
  return {
    width: Math.min(limit.maxWidth, Math.max(DIALOG_MIN_WIDTH, Math.round(size.width))),
    height: Math.min(limit.maxHeight, Math.max(DIALOG_MIN_HEIGHT, Math.round(size.height))),
  }
}

function loadDialogSize(): AutomationDialogSize | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(DIALOG_SIZE_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AutomationDialogSize>
    if (!Number.isFinite(parsed.width) || !Number.isFinite(parsed.height)) return null
    return clampDialogSize({
      width: Number(parsed.width),
      height: Number(parsed.height),
    })
  } catch {
    return null
  }
}

function saveDialogSize(size: AutomationDialogSize): void {
  if (typeof localStorage === 'undefined') return
  localStorage.setItem(DIALOG_SIZE_STORAGE_KEY, JSON.stringify(clampDialogSize(size)))
}

const dialogSize = ref<AutomationDialogSize | null>(
  typeof window === 'undefined' ? null : loadDialogSize(),
)
let resizeMove: ((event: PointerEvent) => void) | null = null
let resizeUp: (() => void) | null = null

const draft = ref<EntityRecordAutomationDto | null>(null)
const draftSetRows = ref<AutomationSetFieldRow[]>([])
const connections = ref<GraphQlFlowTrigger[]>([])
const fieldMetaByName = ref<Map<string, ConditionFieldMeta>>(new Map())
const runtimeFieldProps = reactive<Record<string, Record<string, unknown>>>({})
const autoCompleteTemplates = reactive<Record<string, string | undefined>>({})
const autoCompleteSuggestions = reactive<Record<number, SelectOption[]>>({})
const autoCompleteSelections = reactive<Record<number, SelectOption | null>>({})
const setAutoCompleteSuggestions = reactive<Record<number, SelectOption[]>>({})
const setAutoCompleteSelections = reactive<Record<number, SelectOption | null>>({})
const setFieldPickerVisible = ref(false)
const setFieldPickerIndex = ref(0)
const setFieldDisplays = ref<string[]>([])
const setFieldExcludeIds = ['id']
const conditionFieldPickerVisible = ref(false)
const conditionPickerIndex = ref(0)
const conditionPickerKind = ref<'field' | 'compare'>('field')
const conditionFieldDisplays = ref<string[]>([])
const compareFieldDisplays = ref<string[]>([])

const operatorOptions = computed(() => [
  { label: t('setup.automations.opEq', 'Equals'), value: '_eq' },
  { label: t('setup.automations.opNeq', 'Not equals'), value: '_neq' },
  { label: t('setup.automations.opContains', 'Contains'), value: '_contains' },
  { label: t('setup.automations.opGt', 'Greater than'), value: '_gt' },
  { label: t('setup.automations.opGte', 'Greater or equal'), value: '_gte' },
  { label: t('setup.automations.opLt', 'Less than'), value: '_lt' },
  { label: t('setup.automations.opLte', 'Less or equal'), value: '_lte' },
  { label: t('setup.automations.opNull', 'Is empty'), value: '_null' },
  { label: t('setup.automations.opNnull', 'Is not empty'), value: '_nnull' },
])

const logicOptions = computed(() => [
  { label: t('setup.automations.logicAnd', 'Match all (AND)'), value: 'and' },
  { label: t('setup.automations.logicOr', 'Match any (OR)'), value: 'or' },
])

const triggerOptions = computed(() => [
  { label: t('setup.automations.triggerCreate', 'On create'), value: 'create' },
  { label: t('setup.automations.triggerUpdate', 'On update'), value: 'update' },
  { label: t('setup.automations.triggerDelete', 'On delete'), value: 'delete' },
  { label: t('setup.automations.triggerOpen', 'On open'), value: 'open' },
])

const notifySeverityOptions = computed(() => [
  { label: t('setup.automations.notifyInfo', 'Info'), value: 'info' },
  { label: t('setup.automations.notifyWarn', 'Alarm'), value: 'warn' },
])

const connectionOptions = computed(() => {
  const options = connections.value.map((entry) => ({
    label: entry.enabled
      ? entry.key
      : t('setup.tasks.connectionDisabled', '{key} (disabled)', { key: entry.key }),
    value: entry.key,
  }))
  const known = new Set(options.map((option) => option.value))
  for (const action of draft.value?.actions ?? []) {
    if (action.type !== 'trigger_flow') continue
    const key = action.flowKey.trim()
    if (!key || known.has(key)) continue
    options.push({ label: key, value: key })
    known.add(key)
  }
  return options
})

const valueSourceOptions = computed(() => [
  { label: t('setup.automations.valueSourceLiteral', 'Fixed value'), value: 'literal' },
  { label: t('setup.automations.valueSourceField', 'Other field'), value: 'field' },
])

const noValueOperators = new Set(['_null', '_nnull'])

const dialogVisible = computed({
  get: () => props.visible,
  set: (value: boolean) => emit('update:visible', value),
})

const dialogStyle = computed(() => {
  if (!dialogSize.value) {
    return {
      width: 'min(48rem, 96vw)',
      maxWidth: '96vw',
      maxHeight: '92vh',
    }
  }
  return {
    width: `${dialogSize.value.width}px`,
    height: `${dialogSize.value.height}px`,
    maxWidth: '96vw',
    maxHeight: '92vh',
  }
})

const setFieldPickerValue = computed(
  () => draftSetRows.value[setFieldPickerIndex.value]?.field ?? '',
)

const conditionPickerValue = computed(() => {
  const condition = draft.value?.conditions[conditionPickerIndex.value]
  if (!condition) return ''
  return conditionPickerKind.value === 'compare'
    ? String(condition.compareField ?? '')
    : String(condition.field ?? '')
})

const dialogHeader = computed(() => {
  const name = draft.value?.name?.trim()
  if (name) {
    return t('setup.automations.configureRuleNamed', 'Configure: {name}', {
      name,
    })
  }
  return t('setup.automations.configureRule', 'Configure rule')
})

function cloneRule(rule: EntityRecordAutomationDto): EntityRecordAutomationDto {
  return {
    ...rule,
    sort:
      typeof rule.sort === 'number' && Number.isFinite(rule.sort)
        ? Math.trunc(rule.sort)
        : 10,
    triggers: [...(rule.triggers ?? [])],
    requireChanged: [...(rule.requireChanged ?? [])],
    conditions: (rule.conditions ?? []).map((condition) => ({
      ...condition,
      valueSource: condition.valueSource === 'field' ? 'field' : 'literal',
      compareField: condition.compareField ?? null,
    })),
    setFields: { ...(rule.setFields ?? {}) },
    actions: cloneActions(rule.actions),
  }
}

function cloneActions(
  actions: EntityRecordAutomationActionDto[] | undefined,
): EntityRecordAutomationActionDto[] {
  return (actions ?? []).map((action) => {
    if (action.type === 'break') return { type: 'break' as const }
    if (action.type === 'trigger_flow') {
      return {
        type: 'trigger_flow' as const,
        flowKey: flowTriggerKeyFromWebhook(String(action.flowKey || '')),
      }
    }
    return {
      type: 'notify' as const,
      severity: action.severity === 'warn' ? ('warn' as const) : ('info' as const),
      message: action.message,
    }
  })
}

function cloneSetRows(rows: AutomationSetFieldRow[]): AutomationSetFieldRow[] {
  const next = rows.map((row) => ({ field: row.field, value: row.value }))
  return next.length ? next : [{ field: '', value: '' }]
}

function conditionValueText(condition: { value?: unknown }): string {
  if (condition.value === null || condition.value === undefined) return ''
  return String(condition.value)
}

function ensureConditionDefaults(condition: EntityRecordAutomationConditionDto): void {
  if (condition.valueSource !== 'field') {
    condition.valueSource = 'literal'
  }
}

function conditionFieldMeta(field: string): ConditionFieldMeta | undefined {
  return fieldMetaByName.value.get(field)
}

function conditionValueComponent(field: string) {
  const meta = conditionFieldMeta(field)
  if (!meta?.component) return null
  return resolvePrimeVueComponent(
    resolveFilterValueComponent(meta.component, runtimeFieldProps[field]),
  )
}

function conditionValueProps(field: string): Record<string, unknown> {
  const meta = conditionFieldMeta(field)
  if (!meta) return { fluid: true }
  return filterConditionComponentProps(meta, runtimeFieldProps)
}

function isAutoCompleteConditionField(field: string): boolean {
  const meta = conditionFieldMeta(field)
  return Boolean(meta && isAutoCompleteFilterComponent(meta.component))
}

function onConditionFieldChange(
  condition: EntityRecordAutomationConditionDto,
  field: string,
): void {
  condition.field = field
  condition.value = null
  condition.compareField = null
}

function openConditionFieldPicker(index: number, kind: 'field' | 'compare'): void {
  conditionPickerIndex.value = index
  conditionPickerKind.value = kind
  conditionFieldPickerVisible.value = true
}

function onConditionPickerSelect(path: string): void {
  const condition = draft.value?.conditions[conditionPickerIndex.value]
  if (!condition) return
  if (conditionPickerKind.value === 'compare') {
    condition.compareField = path
    return
  }
  onConditionFieldChange(condition, path)
}

async function loadConditionFieldMetadata(): Promise<void> {
  const collection = props.collection
  if (!collection) {
    fieldMetaByName.value = new Map()
    return
  }

  const conditions = draft.value?.conditions ?? []
  const needed = new Set<string>()
  for (const condition of conditions) {
    if (condition.valueSource === 'field') continue
    if (condition.field) needed.add(condition.field)
  }
  for (const row of draftSetRows.value) {
    if (row.field) needed.add(row.field)
  }
  if (!needed.size) {
    fieldMetaByName.value = new Map()
    return
  }

  let fields: FilterableField[] = []
  try {
    fields = await listFilterableFields(collection)
  } catch {
    fieldMetaByName.value = new Map()
    return
  }

  const nextMeta = new Map<string, ConditionFieldMeta>()
  const relations = (await getCachedRelations()) as RelationDefinition[]

  async function rememberFieldMeta(
    fieldKey: string,
    ownerCollection: string,
    definition: FilterableField,
  ): Promise<void> {
    nextMeta.set(fieldKey, {
      field: fieldKey,
      type: definition.type,
      component: definition.component,
      relatedCollection: definition.relatedCollection,
    })
    try {
      const metadata = await fetchFieldRuntimeMetadata(
        ownerCollection,
        definition.field,
        definition.component,
      )
      runtimeFieldProps[fieldKey] = metadata.props
      autoCompleteTemplates[fieldKey] = metadata.template
    } catch {
      runtimeFieldProps[fieldKey] = {}
    }
  }

  for (const field of fields) {
    if (!needed.has(field.field)) continue
    await rememberFieldMeta(field.field, collection, field)
  }

  for (const fieldKey of needed) {
    if (nextMeta.has(fieldKey)) continue
    const path = splitAutomationSetFieldPath(fieldKey)
    if (!path) continue
    const related =
      relatedCollectionForCollectionField(relations, collection, path.root) || ''
    if (!related) continue
    try {
      const relatedFields = await listFilterableFields(related)
      const child = relatedFields.find((entry) => entry.field === path.leaf)
      if (!child) continue
      await rememberFieldMeta(fieldKey, related, child)
    } catch {
      // Nested metadata is optional; the value stays a text input.
    }
  }
  fieldMetaByName.value = nextMeta
  await syncAutoCompleteSelections()
  await syncSetAutoCompleteSelections()
}

async function searchConditionRelatedOptions(
  index: number,
  condition: EntityRecordAutomationConditionDto,
  event: { query?: string },
): Promise<void> {
  const meta = conditionFieldMeta(condition.field)
  if (!meta?.relatedCollection) {
    autoCompleteSuggestions[index] = []
    return
  }
  autoCompleteSuggestions[index] = await searchRelatedCollectionOptions(
    meta.relatedCollection,
    event.query ?? '',
    autoCompleteTemplates[condition.field],
  )
}

function updateAutoCompleteConditionValue(
  index: number,
  condition: EntityRecordAutomationConditionDto,
  value: SelectOption | null,
): void {
  autoCompleteSelections[index] = value
  condition.value = value?.value ?? null
}

async function syncAutoCompleteSelections(): Promise<void> {
  const conditions = draft.value?.conditions ?? []
  for (let index = 0; index < conditions.length; index += 1) {
    const condition = conditions[index]
    if (
      !condition ||
      condition.valueSource === 'field' ||
      noValueOperators.has(condition.operator) ||
      !isAutoCompleteConditionField(condition.field)
    ) {
      autoCompleteSelections[index] = null
      continue
    }

    const meta = conditionFieldMeta(condition.field)
    const value = condition.value
    if (
      !meta?.relatedCollection ||
      (typeof value !== 'string' && typeof value !== 'number')
    ) {
      autoCompleteSelections[index] = null
      continue
    }

    autoCompleteSelections[index] = await fetchRelatedCollectionOptionById(
      meta.relatedCollection,
      value,
      autoCompleteTemplates[condition.field],
    )
  }
}

function addCondition(): void {
  if (!draft.value) return
  draft.value.conditions.push({
    field: props.fieldOptions[0]?.value ?? '',
    operator: '_nnull',
    value: null,
    valueSource: 'literal',
    compareField: null,
  })
}

function removeCondition(index: number): void {
  draft.value?.conditions.splice(index, 1)
  for (const key of Object.keys(autoCompleteSelections)) {
    delete autoCompleteSelections[Number(key)]
  }
  for (const key of Object.keys(autoCompleteSuggestions)) {
    delete autoCompleteSuggestions[Number(key)]
  }
  void syncAutoCompleteSelections()
}

function addSetFieldRow(): void {
  draftSetRows.value.push({ field: '', value: '' })
}

function removeSetFieldRow(index: number): void {
  draftSetRows.value.splice(index, 1)
  if (!draftSetRows.value.length) {
    draftSetRows.value = [{ field: '', value: '' }]
  }
  for (const key of Object.keys(setAutoCompleteSelections)) {
    delete setAutoCompleteSelections[Number(key)]
  }
  for (const key of Object.keys(setAutoCompleteSuggestions)) {
    delete setAutoCompleteSuggestions[Number(key)]
  }
  void syncSetAutoCompleteSelections()
}

function onSetFieldChange(row: AutomationSetFieldRow, field: string): void {
  row.field = field
  row.value = ''
  void loadConditionFieldMetadata()
}

function openSetFieldPicker(index: number): void {
  setFieldPickerIndex.value = index
  setFieldPickerVisible.value = true
}

function onSetFieldSelect(path: string): void {
  const row = draftSetRows.value[setFieldPickerIndex.value]
  if (!row) return
  onSetFieldChange(row, path)
}

function serializeSetFieldValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return String(value)
  return String(value)
}

function setFieldModelValue(field: string, raw: string): unknown {
  if (!raw) return null
  const meta = conditionFieldMeta(field)
  if (!meta) return raw
  if (meta.component === 'Checkbox' || meta.component === 'ToggleSwitch') {
    if (raw === 'true') return true
    if (raw === 'false') return false
  }
  if (
    meta.component === 'DatePicker' ||
    meta.component === 'Calendar'
  ) {
    const date = new Date(raw)
    return Number.isNaN(date.getTime()) ? raw : date
  }
  if (
    meta.component === 'InputNumber' ||
    meta.type === 'integer' ||
    meta.type === 'float'
  ) {
    const n = Number(raw)
    return Number.isFinite(n) ? n : raw
  }
  return raw
}

async function searchSetRelatedOptions(
  index: number,
  field: string,
  event: { query?: string },
): Promise<void> {
  const meta = conditionFieldMeta(field)
  if (!meta?.relatedCollection) {
    setAutoCompleteSuggestions[index] = []
    return
  }
  setAutoCompleteSuggestions[index] = await searchRelatedCollectionOptions(
    meta.relatedCollection,
    event.query ?? '',
    autoCompleteTemplates[field],
  )
}

function updateAutoCompleteSetValue(
  index: number,
  row: AutomationSetFieldRow,
  value: SelectOption | null,
): void {
  setAutoCompleteSelections[index] = value
  row.value =
    value?.value === null || value?.value === undefined
      ? ''
      : String(value.value)
}

async function syncSetAutoCompleteSelections(): Promise<void> {
  for (let index = 0; index < draftSetRows.value.length; index += 1) {
    const row = draftSetRows.value[index]
    if (
      !row ||
      !isAutoCompleteConditionField(row.field) ||
      !row.value.trim() ||
      isAutomationExpressionValue(row.value)
    ) {
      setAutoCompleteSelections[index] = null
      continue
    }
    const meta = conditionFieldMeta(row.field)
    if (!meta?.relatedCollection) {
      setAutoCompleteSelections[index] = null
      continue
    }
    setAutoCompleteSelections[index] = await fetchRelatedCollectionOptionById(
      meta.relatedCollection,
      row.value,
      autoCompleteTemplates[row.field],
    )
  }
}

function addNotifyAction(): void {
  if (!draft.value) return
  if (!draft.value.actions) draft.value.actions = []
  draft.value.actions.push({
    type: 'notify',
    severity: 'info',
    message: '',
  })
}

function addTriggerFlowAction(): void {
  if (!draft.value) return
  if (!draft.value.actions) draft.value.actions = []
  draft.value.actions.push({
    type: 'trigger_flow',
    flowKey: '',
  })
}

function addBreakAction(): void {
  if (!draft.value) return
  if (!draft.value.actions) draft.value.actions = []
  if (draft.value.actions.some((action) => action.type === 'break')) return
  draft.value.actions.push({ type: 'break' })
}

function removeAction(index: number): void {
  draft.value?.actions.splice(index, 1)
}

function automationDialogElement(): HTMLElement | null {
  return document.querySelector('.setup-automation-editor-dialog')
}

function stopDialogResize(): void {
  if (resizeMove) window.removeEventListener('pointermove', resizeMove)
  if (resizeUp) window.removeEventListener('pointerup', resizeUp)
  resizeMove = null
  resizeUp = null
}

function startDialogResize(event: PointerEvent): void {
  const dialog = automationDialogElement()
  if (!dialog) return
  event.preventDefault()
  stopDialogResize()
  const rect = dialog.getBoundingClientRect()
  const startX = event.clientX
  const startY = event.clientY
  const startWidth = rect.width
  const startHeight = rect.height
  resizeMove = (moveEvent: PointerEvent) => {
    dialogSize.value = clampDialogSize({
      width: startWidth + (moveEvent.clientX - startX),
      height: startHeight + (moveEvent.clientY - startY),
    })
  }
  resizeUp = () => {
    stopDialogResize()
    if (dialogSize.value) saveDialogSize(dialogSize.value)
  }
  window.addEventListener('pointermove', resizeMove)
  window.addEventListener('pointerup', resizeUp)
}

function close(): void {
  dialogVisible.value = false
}

function apply(): void {
  if (!draft.value) return
  emit('apply', {
    rule: cloneRule(draft.value),
    setFieldRows: cloneSetRows(draftSetRows.value),
  })
  close()
}

function hintTooltip(value: string) {
  return { value, class: 'setup-automation-hint-tooltip' }
}

async function loadConnections(): Promise<void> {
  try {
    connections.value = await fetchFlowTriggers()
  } catch {
    connections.value = []
  }
}

watch(
  () => props.visible,
  async (visible) => {
    if (!visible) {
      stopDialogResize()
      return
    }
    dialogSize.value = loadDialogSize()
    await nextTick()
  },
)

onBeforeUnmount(() => {
  stopDialogResize()
})

watch(
  () => [props.visible, props.rule] as const,
  ([visible, rule]) => {
    if (!visible || !rule) {
      draft.value = null
      draftSetRows.value = []
      setFieldDisplays.value = []
      setFieldPickerVisible.value = false
      conditionFieldDisplays.value = []
      compareFieldDisplays.value = []
      conditionFieldPickerVisible.value = false
      fieldMetaByName.value = new Map()
      for (const key of Object.keys(setAutoCompleteSelections)) {
        delete setAutoCompleteSelections[Number(key)]
      }
      for (const key of Object.keys(setAutoCompleteSuggestions)) {
        delete setAutoCompleteSuggestions[Number(key)]
      }
      return
    }
    draft.value = cloneRule(rule)
    draftSetRows.value = cloneSetRows(props.setFieldRows)
    void loadConnections()
  },
  { immediate: true },
)

watch(
  () =>
    [
      props.visible,
      props.collection,
      draft.value?.conditions?.map(
        (condition) =>
          `${condition.field}:${condition.valueSource ?? 'literal'}:${condition.operator}`,
      ),
      draftSetRows.value.map((row) => row.field).join('|'),
    ] as const,
  ([visible]) => {
    if (!visible || !draft.value) return
    void loadConditionFieldMetadata()
  },
  { immediate: true },
)

watch(
  () =>
    [
      props.visible,
      props.collection,
      draftSetRows.value.map((row) => row.field).join('\0'),
    ] as const,
  async ([visible, collection]) => {
    const rows = draftSetRows.value
    if (!visible || !collection) {
      setFieldDisplays.value = rows.map((row) => row.field)
      return
    }
    try {
      const session = createRelatedFieldTreeSession({
        collection,
        maxDepth: 1,
        writableOnly: true,
        excludeFields: setFieldExcludeIds,
      })
      const displays: string[] = []
      for (const row of rows) {
        const path = String(row.field || '').trim()
        if (!path) {
          displays.push('')
          continue
        }
        await session.ensurePath(path)
        displays.push(session.labelForPath(path) || path)
      }
      setFieldDisplays.value = displays
    } catch {
      setFieldDisplays.value = rows.map((row) => row.field)
    }
  },
  { immediate: true },
)

watch(
  () =>
    [
      props.visible,
      props.collection,
      (draft.value?.conditions ?? [])
        .map((condition) => `${condition.field}\0${condition.compareField ?? ''}`)
        .join('|'),
    ] as const,
  async ([visible, collection]) => {
    const conditions = draft.value?.conditions ?? []
    if (!visible || !collection) {
      conditionFieldDisplays.value = conditions.map((condition) => condition.field)
      compareFieldDisplays.value = conditions.map(
        (condition) => String(condition.compareField ?? ''),
      )
      return
    }
    try {
      const session = createRelatedFieldTreeSession({
        collection,
        maxDepth: 0,
        excludeFields: setFieldExcludeIds,
      })
      const fieldDisplays: string[] = []
      const compareDisplays: string[] = []
      for (const condition of conditions) {
        const fieldPath = String(condition.field || '').trim()
        const comparePath = String(condition.compareField || '').trim()
        if (fieldPath) {
          await session.ensurePath(fieldPath)
          fieldDisplays.push(session.labelForPath(fieldPath) || fieldPath)
        } else {
          fieldDisplays.push('')
        }
        if (comparePath) {
          await session.ensurePath(comparePath)
          compareDisplays.push(session.labelForPath(comparePath) || comparePath)
        } else {
          compareDisplays.push('')
        }
      }
      conditionFieldDisplays.value = fieldDisplays
      compareFieldDisplays.value = compareDisplays
    } catch {
      conditionFieldDisplays.value = conditions.map((condition) => condition.field)
      compareFieldDisplays.value = conditions.map(
        (condition) => String(condition.compareField ?? ''),
      )
    }
  },
  { immediate: true },
)
</script>

<template>
  <Dialog
    v-model:visible="dialogVisible"
    modal
    :header="dialogHeader"
    class="setup-automation-editor-dialog"
    :style="dialogStyle"
    :content-style="{
      minWidth: 0,
      overflowX: 'hidden',
      overflowY: 'auto',
    }"
    :dismissable-mask="true"
  >
    <div
      v-if="draft"
      class="setup-automation-editor"
    >
      <section class="setup-automation-panel">
        <div class="setup-automation-panel__grid">
          <label class="setup-automation-field">
            {{ t('setup.automations.ruleName', 'Rule name') }}
            <InputText
              v-model="draft.name"
              fluid
              :placeholder="t('setup.automations.ruleName', 'Rule name')"
            />
          </label>
          <label class="setup-automation-field">
            <span class="setup-automation-field__label">
              {{ t('setup.automations.sort', 'Sort') }}
              <button
                type="button"
                class="setup-automation-hint"
                :aria-label="t('common.hint', 'Hint')"
                v-tooltip.bottom="hintTooltip(t(
                  'setup.automations.sortHint',
                  'Lower number runs first. Same sort → by name.',
                ))"
              />
            </span>
            <InputNumber
              v-model="draft.sort"
              fluid
              :use-grouping="false"
              :min="0"
              :step="10"
              show-buttons
            />
          </label>
        </div>
        <label class="setup-automation-check">
          <ToggleSwitch v-model="draft.enabled" />
          <span>{{ t('setup.automations.enabled', 'Enabled') }}</span>
        </label>
      </section>

      <section class="setup-automation-panel">
        <h3 class="setup-automation-panel__title m-0">
          {{ t('setup.automations.triggers', 'Triggers') }}
        </h3>
        <div class="setup-automation-panel__grid">
          <label class="setup-automation-field">
            {{ t('setup.automations.triggers', 'Triggers') }}
            <MultiSelect
              v-model="draft.triggers"
              :options="triggerOptions"
              option-label="label"
              option-value="value"
              display="chip"
              fluid
              :placeholder="t('setup.automations.triggersPlaceholder', 'Select triggers')"
            />
          </label>
          <label class="setup-automation-field">
            {{ t('setup.automations.requireChanged', 'Require field changed') }}
            <MultiSelect
              v-model="draft.requireChanged"
              :options="fieldOptions"
              option-label="label"
              option-value="value"
              display="chip"
              filter
              fluid
              :placeholder="
                t(
                  'setup.automations.requireChangedPlaceholder',
                  'Optional — only run when these fields change',
                )
              "
            />
          </label>
        </div>
        <label class="setup-automation-field">
          {{ t('setup.automations.logic', 'Condition logic') }}
          <Select
            v-model="draft.logic"
            :options="logicOptions"
            option-label="label"
            option-value="value"
            fluid
          />
        </label>
      </section>

      <section class="setup-automation-panel">
        <div class="setup-automation-panel__heading">
          <h3 class="setup-automation-panel__title m-0">
            {{ t('setup.automations.conditions', 'Conditions') }}
          </h3>
          <button
            type="button"
            class="setup-automation-hint"
            :aria-label="t('common.hint', 'Hint')"
            v-tooltip.bottom="hintTooltip(t(
              'setup.automations.conditionsHint',
              'Optional. Empty list = always match (still respects triggers and require-changed). Compare to a fixed value or another field (e.g. fulfilled_qty ≥ quantity).',
            ))"
          />
          <Button
            :label="t('setup.automations.addCondition', 'Add condition')"
            icon="pi pi-plus"
            size="small"
            severity="secondary"
            text
            class="ml-auto"
            @click="addCondition"
          />
        </div>

        <div
          v-for="(condition, cIndex) in draft.conditions"
          :key="`${draft.id}-c-${cIndex}`"
          class="setup-automation-row"
        >
          <div class="setup-automation-row__field setup-automation-row__picker">
            <InputText
              :model-value="conditionFieldDisplays[cIndex] || condition.field"
              readonly
              class="setup-automation-row__picker-input"
              :placeholder="t('setup.automations.field', 'Field')"
            />
            <Button
              label="..."
              severity="secondary"
              :aria-label="t('tableSettings.barcodeLookupChoose', 'Choose')"
              @click="openConditionFieldPicker(cIndex, 'field')"
            />
          </div>
          <Select
            v-model="condition.operator"
            :options="operatorOptions"
            option-label="label"
            option-value="value"
            class="setup-automation-row__op"
          />
          <template v-if="!noValueOperators.has(condition.operator)">
            <Select
              :model-value="condition.valueSource === 'field' ? 'field' : 'literal'"
              :options="valueSourceOptions"
              option-label="label"
              option-value="value"
              class="setup-automation-row__source"
              @update:model-value="
                condition.valueSource = $event === 'field' ? 'field' : 'literal';
                ensureConditionDefaults(condition)
              "
            />
            <div
              v-if="condition.valueSource === 'field'"
              class="setup-automation-row__value setup-automation-row__picker"
            >
              <InputText
                :model-value="compareFieldDisplays[cIndex] || condition.compareField || ''"
                readonly
                class="setup-automation-row__picker-input"
                :placeholder="t('setup.automations.compareField', 'Compare to field')"
              />
              <Button
                label="..."
                severity="secondary"
                :aria-label="t('tableSettings.barcodeLookupChoose', 'Choose')"
                @click="openConditionFieldPicker(cIndex, 'compare')"
              />
            </div>
            <component
              :is="conditionValueComponent(condition.field)"
              v-else-if="
                conditionValueComponent(condition.field) &&
                !isAutoCompleteConditionField(condition.field)
              "
              :model-value="condition.value"
              v-bind="conditionValueProps(condition.field)"
              class="setup-automation-row__value"
              @update:model-value="condition.value = $event"
            />
            <component
              :is="conditionValueComponent(condition.field)"
              v-else-if="conditionValueComponent(condition.field)"
              :model-value="autoCompleteSelections[cIndex]"
              :suggestions="autoCompleteSuggestions[cIndex] ?? []"
              v-bind="conditionValueProps(condition.field)"
              class="setup-automation-row__value"
              @update:model-value="
                updateAutoCompleteConditionValue(cIndex, condition, $event)
              "
              @complete="searchConditionRelatedOptions(cIndex, condition, $event)"
            />
            <InputText
              v-else
              :model-value="conditionValueText(condition)"
              class="setup-automation-row__value"
              :placeholder="t('setup.automations.value', 'Value')"
              @update:model-value="condition.value = $event"
            />
          </template>
          <span
            v-else
            class="setup-automation-row__value setup-automation-row__value--empty"
          />
          <Button
            icon="pi pi-times"
            severity="secondary"
            text
            rounded
            class="setup-automation-row__remove"
            :aria-label="t('common.remove', 'Remove')"
            @click="removeCondition(cIndex)"
          />
        </div>
      </section>

      <section class="setup-automation-panel">
        <div class="setup-automation-panel__heading">
          <h3 class="setup-automation-panel__title m-0">
            {{ t('setup.automations.setFields', 'Set fields') }}
          </h3>
          <button
            type="button"
            class="setup-automation-hint"
            :aria-label="t('common.hint', 'Hint')"
            v-tooltip.bottom="hintTooltip(t(
              'setup.automations.setFieldsHint',
              'Lookups and picklists show a value picker. You can also use $NOW / $NULL, {{ templates }}, related paths, FIND / FIND_BETWEEN, and JSON_GET.',
            ))"
          />
          <Button
            :label="t('setup.automations.addSetField', 'Add field to set')"
            icon="pi pi-plus"
            size="small"
            severity="secondary"
            text
            class="ml-auto"
            @click="addSetFieldRow"
          />
        </div>
        <div
          v-for="(row, sIndex) in draftSetRows"
          :key="`${draft.id}-s-${sIndex}`"
          class="setup-automation-row"
        >
          <div class="setup-automation-row__field setup-automation-row__picker">
            <InputText
              :model-value="setFieldDisplays[sIndex] || row.field"
              readonly
              class="setup-automation-row__picker-input"
              :placeholder="t('setup.automations.field', 'Field')"
            />
            <Button
              label="..."
              severity="secondary"
              :aria-label="t('tableSettings.barcodeLookupChoose', 'Choose')"
              @click="openSetFieldPicker(sIndex)"
            />
          </div>
          <component
            :is="conditionValueComponent(row.field)"
            v-if="
              conditionValueComponent(row.field) &&
              !isAutoCompleteConditionField(row.field) &&
              !isAutomationExpressionValue(row.value)
            "
            :model-value="setFieldModelValue(row.field, row.value)"
            v-bind="conditionValueProps(row.field)"
            class="setup-automation-row__value"
            @update:model-value="row.value = serializeSetFieldValue($event)"
          />
          <component
            :is="conditionValueComponent(row.field)"
            v-else-if="
              conditionValueComponent(row.field) &&
              !isAutomationExpressionValue(row.value)
            "
            :model-value="setAutoCompleteSelections[sIndex]"
            :suggestions="setAutoCompleteSuggestions[sIndex] ?? []"
            v-bind="conditionValueProps(row.field)"
            class="setup-automation-row__value"
            @update:model-value="updateAutoCompleteSetValue(sIndex, row, $event)"
            @complete="searchSetRelatedOptions(sIndex, row.field, $event)"
          />
          <InputText
            v-else
            v-model="row.value"
            class="setup-automation-row__value"
            :placeholder="
              t(
                'setup.automations.setValuePlaceholder',
                'Value, $NOW / $NULL, or {{DATE_ADD_DAYS(project.date_start, offset_days)}}',
              )
            "
          />
          <Button
            icon="pi pi-times"
            severity="secondary"
            text
            rounded
            class="setup-automation-row__remove"
            :aria-label="t('common.remove', 'Remove')"
            @click="removeSetFieldRow(sIndex)"
          />
        </div>
      </section>

      <section class="setup-automation-panel">
        <div class="setup-automation-panel__heading">
          <h3 class="setup-automation-panel__title m-0">
            {{ t('setup.automations.actions', 'Actions') }}
          </h3>
          <button
            type="button"
            class="setup-automation-hint"
            :aria-label="t('common.hint', 'Hint')"
            v-tooltip.bottom="hintTooltip(t(
              'setup.automations.actionsHint',
              'Optional. Notify shows a toast to the current user. Call external flow needs a key from Setup → External Flows (not an external URL). Break stops later rules.',
            ))"
          />
          <div class="ml-auto flex flex-wrap gap-1">
            <Button
              :label="t('setup.automations.addNotify', 'Add notification')"
              icon="pi pi-plus"
              size="small"
              severity="secondary"
              text
              @click="addNotifyAction"
            />
            <Button
              :label="t('setup.automations.addFlow', 'Add external flow')"
              icon="pi pi-plus"
              size="small"
              severity="secondary"
              text
              @click="addTriggerFlowAction"
            />
            <Button
              :label="t('setup.automations.addBreak', 'Add break')"
              icon="pi pi-plus"
              size="small"
              severity="secondary"
              text
              :disabled="draft.actions.some((action) => action.type === 'break')"
              @click="addBreakAction"
            />
          </div>
        </div>
        <div
          v-for="(action, aIndex) in draft.actions"
          :key="`${draft.id}-a-${aIndex}`"
          class="setup-automation-row"
        >
          <template v-if="action.type === 'notify'">
            <Tag
              :value="t('setup.automations.actionNotify', 'Notify')"
              severity="info"
            />
            <Select
              v-model="action.severity"
              :options="notifySeverityOptions"
              option-label="label"
              option-value="value"
              class="setup-automation-row__op"
            />
            <InputText
              v-model="action.message"
              class="setup-automation-row__value"
              :placeholder="
                t('setup.automations.notifyMessagePlaceholder', 'Toast message')
              "
            />
          </template>
          <template v-else-if="action.type === 'trigger_flow'">
            <Tag
              :value="t('setup.automations.actionTriggerFlow', 'Call external flow')"
              severity="success"
            />
            <Select
              v-model="action.flowKey"
              :options="connectionOptions"
              option-label="label"
              option-value="value"
              filter
              class="setup-automation-row__value"
              :placeholder="
                t('setup.automations.flowKeyPlaceholder', 'Select external flow')
              "
            />
          </template>
          <template v-else>
            <Tag
              :value="t('setup.automations.actionBreak', 'Break')"
              severity="warn"
            />
            <span class="setup-automation-muted">
              {{
                t(
                  'setup.automations.breakHint',
                  'Stop processing later automation rules',
                )
              }}
            </span>
          </template>
          <Button
            icon="pi pi-times"
            severity="secondary"
            text
            rounded
            class="setup-automation-row__remove"
            :aria-label="t('common.remove', 'Remove')"
            @click="removeAction(aIndex)"
          />
        </div>
      </section>
    </div>

    <template #footer>
      <Button
        :label="t('common.cancel', 'Cancel')"
        severity="secondary"
        text
        @click="close"
      />
      <Button
        :label="t('common.apply', 'Apply')"
        :disabled="!draft"
        @click="apply"
      />
      <button
        type="button"
        class="setup-automation-editor-dialog__resize"
        :aria-label="t('setup.automations.resizeDialog', 'Resize dialog')"
        @pointerdown="startDialogResize"
      />
    </template>
  </Dialog>

  <RelatedFieldPickerDialog
    v-model:visible="setFieldPickerVisible"
    :collection="collection"
    :model-value="setFieldPickerValue"
    :max-depth="1"
    writable-only
    :exclude-fields="setFieldExcludeIds"
    :header="t('tableSettings.relatedFieldPickerSetTitle', 'Choose field')"
    @select="onSetFieldSelect"
  />
  <RelatedFieldPickerDialog
    v-model:visible="conditionFieldPickerVisible"
    :collection="collection"
    :model-value="conditionPickerValue"
    :max-depth="0"
    :exclude-fields="setFieldExcludeIds"
    :header="t('tableSettings.relatedFieldPickerSetTitle', 'Choose field')"
    @select="onConditionPickerSelect"
  />
</template>

<style scoped>
.setup-automation-editor {
  --auto-wash: var(--app-hover, var(--p-content-hover-background, #edf3f4));
  --auto-card: var(--app-panel, #fff);
  --auto-ink: var(--app-text, #37352f);
  --auto-ink-muted: var(--app-text-muted, #64748b);
  --auto-line: var(--app-border, #e2e8f0);
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  min-width: 0;
  max-width: 100%;
  font-family: Inter, system-ui, sans-serif;
  color: var(--auto-ink);
}

.setup-automation-panel {
  width: 100%;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  display: grid;
  gap: 0.55rem;
  border: 1px solid var(--auto-line);
  border-radius: 8px;
  background: var(--auto-wash);
  padding: 0.55rem 0.5rem 0.65rem;
}

.setup-automation-panel__heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.4rem;
  min-width: 0;
}

.setup-automation-panel__title {
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--auto-ink);
}

.setup-automation-panel__grid {
  display: grid;
  gap: 0.5rem 0.65rem;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  min-width: 0;
}

.setup-automation-field {
  display: grid;
  gap: 0.25rem;
  min-width: 0;
  max-width: 100%;
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--auto-ink-muted);
}

.setup-automation-field :deep(.p-multiselect),
.setup-automation-field :deep(.p-select),
.setup-automation-row :deep(.p-select),
.setup-automation-row :deep(.p-inputtext),
.setup-automation-row :deep(.p-autocomplete),
.setup-automation-row :deep(.p-inputnumber) {
  min-width: 0;
  max-width: 100%;
}

.setup-automation-field__label {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}

.setup-automation-check {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--auto-ink-muted);
  cursor: pointer;
}

.setup-automation-muted {
  flex: 1;
  min-width: 0;
  font-size: 0.75rem;
  color: var(--auto-ink-muted);
}

.setup-automation-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
  min-width: 0;
  max-width: 100%;
  padding: 0.4rem 0.45rem;
  border: 1px solid var(--auto-line);
  border-radius: 6px;
  background: var(--auto-card);
}

.setup-automation-row__field {
  flex: 1.2;
  min-width: 0;
}

.setup-automation-row__picker {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.setup-automation-row__picker-input {
  flex: 1 1 auto;
  min-width: 0;
}

.setup-automation-row__op {
  flex: 0.85 1 7.5rem;
  min-width: 0;
}

.setup-automation-row__source {
  flex: 0.75 1 7rem;
  min-width: 0;
}

.setup-automation-row__value {
  flex: 1;
  min-width: 0;
}

.setup-automation-row__value--empty {
  flex: 1;
}

.setup-automation-row__remove {
  width: 1.75rem;
  height: 1.75rem;
  flex: 0 0 auto;
}

.setup-automation-hint {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 0.95rem;
  height: 0.95rem;
  margin: 0;
  padding: 0;
  border: 1px solid var(--auto-line);
  border-radius: 50%;
  background: transparent;
  color: var(--auto-ink-muted);
  font-size: 0.58rem;
  font-style: italic;
  font-weight: 600;
  line-height: 1;
  cursor: help;
}

.setup-automation-hint:focus-visible {
  outline: 2px solid var(--p-primary-color, #10b981);
  outline-offset: 2px;
}

.setup-automation-hint::before {
  content: 'i';
}

@media (max-width: 768px) {
  .setup-automation-panel__grid {
    grid-template-columns: 1fr;
  }

  .setup-automation-row {
    flex-wrap: wrap;
  }
}
</style>

<style>
.setup-automation-editor-dialog.p-dialog {
  position: relative;
  display: flex;
  flex-direction: column;
  max-width: 96vw;
  max-height: 92vh;
}

.setup-automation-editor-dialog .p-dialog-header {
  padding: 0.55rem 0.75rem;
}

.setup-automation-editor-dialog .p-dialog-content {
  min-width: 0;
  overflow-x: hidden !important;
  padding: 0.35rem 0.65rem 0.65rem !important;
}

.setup-automation-editor-dialog .p-dialog-footer {
  padding: 0.45rem 0.75rem 0.65rem;
}

.setup-automation-editor-dialog__resize {
  position: absolute;
  right: 0.15rem;
  bottom: 0.15rem;
  width: 1rem;
  height: 1rem;
  padding: 0;
  border: 0;
  background:
    linear-gradient(135deg, transparent 55%, var(--app-text-muted, #64748b) 55%, var(--app-text-muted, #64748b) 62%, transparent 62%),
    linear-gradient(135deg, transparent 72%, var(--app-text-muted, #64748b) 72%, var(--app-text-muted, #64748b) 79%, transparent 79%);
  cursor: nwse-resize;
}

.setup-automation-hint-tooltip,
.setup-automation-hint-tooltip .p-tooltip-text {
  max-width: 18rem;
  font-size: 0.75rem;
  line-height: 1.35;
}
</style>
