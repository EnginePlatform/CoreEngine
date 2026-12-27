<script lang="ts">
export default {
  name: 'RelatedFieldTreePanel',
}
</script>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useTranslation } from '@/core/translation'
import { MAX_NESTED_FIELD_TREE_DEPTH } from '@/core/fieldOptions'
import {
  createRelatedFieldTreeSession,
  filterRelatedFieldPickerNodes,
  filterRelatedFieldTreeNodes,
  pruneSelectedRelatedFieldTreeNodes,
  type RelatedFieldTreeNode,
  type RelatedFieldTreeSession,
  type RelatedFieldTreeSessionOptions,
} from '@/core/relatedFieldTree'
import { fetchCollectionLabel } from '@/modules/entities/services/collectionSchema'
import { isFilterableSchemaField } from '@/modules/config/services/listFilterSettings'

interface VisibleRow {
  node: RelatedFieldTreeNode
  depth: number
}

interface BreadcrumbItem {
  path: string
  label: string
}

const props = withDefaults(
  defineProps<{
    collection: string
    modelValue?: string
    maxDepth?: number
    writableOnly?: boolean
    excludeFields?: string[]
    excludePaths?: string[]
    showBreadcrumbs?: boolean
    showApiName?: boolean
    selectable?: boolean
    fill?: boolean
    active?: boolean
    emptyMessage?: string
    /** Keep only fields that list filters can query. */
    filterableOnly?: boolean
    /** Extra per-field gate applied at every tree level. */
    includeField?: RelatedFieldTreeSessionOptions['includeField']
    /** Keep lookup hops that can reach this related collection. */
    reachableRelatedCollection?: string
    draggable?: boolean
    /** Compact controls used by filter and barcode pickers. */
    compact?: boolean
  }>(),
  {
    modelValue: '',
    maxDepth: MAX_NESTED_FIELD_TREE_DEPTH,
    writableOnly: false,
    excludeFields: () => [],
    excludePaths: () => [],
    showBreadcrumbs: true,
    showApiName: true,
    selectable: true,
    fill: false,
    active: true,
    emptyMessage: '',
    filterableOnly: false,
    includeField: undefined,
    reachableRelatedCollection: '',
    draggable: false,
    compact: true,
  },
)

const controlSize = computed(() => (props.compact ? 'small' : undefined))

const emit = defineEmits<{
  select: [path: string]
  add: [node: RelatedFieldTreeNode]
  dragStart: [node: RelatedFieldTreeNode]
  dragEnd: []
}>()

const { t } = useTranslation()

const loading = ref(false)
const error = ref<string | null>(null)
const searchQuery = ref('')
const showSystemFields = ref(false)
const nodes = ref<RelatedFieldTreeNode[]>([])
const expandedKeys = ref<Record<string, boolean>>({})
const highlightedPath = ref('')
const collectionLabel = ref('')
let session: RelatedFieldTreeSession | null = null
let loadToken = 0

const excludedPathSet = computed(() => new Set(props.excludePaths))

const filteredNodes = computed(() => {
  const pruned = pruneSelectedRelatedFieldTreeNodes(
    nodes.value,
    excludedPathSet.value,
  )
  return filterRelatedFieldTreeNodes(
    filterRelatedFieldPickerNodes(pruned, {
      showSystemFields: showSystemFields.value,
      searchQuery: searchQuery.value,
      keepPath: highlightedPath.value,
      writableOnly: props.writableOnly,
    }),
    searchQuery.value,
  )
})

const visibleRows = computed(() =>
  flattenVisibleRows(filteredNodes.value, expandedKeys.value, Boolean(searchQuery.value.trim())),
)

const breadcrumbs = computed((): BreadcrumbItem[] => {
  const items: BreadcrumbItem[] = [
    {
      path: '',
      label: collectionLabel.value || props.collection,
    },
  ]
  const parts = highlightedPath.value.split('.').filter(Boolean)
  let walk = ''
  for (const part of parts) {
    walk = walk ? `${walk}.${part}` : part
    const node = findNode(nodes.value, walk)
    items.push({
      path: walk,
      label: node?.label || part,
    })
  }
  return items
})

const hasLoadedNodes = computed(() => nodes.value.length > 0)

watch(
  () =>
    [
      props.active,
      props.collection,
      props.modelValue,
      props.writableOnly,
      props.maxDepth,
      props.excludeFields.join('\0'),
      props.filterableOnly,
      props.includeField,
      props.reachableRelatedCollection,
    ] as const,
  ([active]) => {
    if (!active) return
    void loadTree()
  },
  { immediate: true },
)

watch(searchQuery, (query) => {
  if (!query.trim() || !session) return
  void loadSearchScope()
})

function findNode(
  list: RelatedFieldTreeNode[],
  path: string,
): RelatedFieldTreeNode | null {
  for (const node of list) {
    if (node.key === path) return node
    const child = findNode(node.children, path)
    if (child) return child
  }
  return null
}

function flattenVisibleRows(
  list: RelatedFieldTreeNode[],
  expanded: Record<string, boolean>,
  forceExpandMatches: boolean,
  depth = 0,
): VisibleRow[] {
  const rows: VisibleRow[] = []
  for (const node of list) {
    rows.push({ node, depth })
    const showChildren =
      node.children.length > 0 &&
      (forceExpandMatches || expanded[node.key])
    if (showChildren) {
      rows.push(
        ...flattenVisibleRows(node.children, expanded, forceExpandMatches, depth + 1),
      )
    }
  }
  return rows
}

function ancestorPaths(path: string): string[] {
  const parts = path.split('.').filter(Boolean)
  const ancestors: string[] = []
  for (let index = 1; index < parts.length; index += 1) {
    ancestors.push(parts.slice(0, index).join('.'))
  }
  return ancestors
}

async function loadTree(): Promise<void> {
  const token = ++loadToken
  loading.value = true
  error.value = null
  searchQuery.value = ''
  showSystemFields.value = false
  nodes.value = []
  expandedKeys.value = {}
  highlightedPath.value = String(props.modelValue || '').trim()

  try {
    session = createRelatedFieldTreeSession({
      collection: props.collection,
      maxDepth: props.maxDepth,
      writableOnly: props.writableOnly,
      excludeFields: props.excludeFields,
      includeField:
        props.includeField ??
        (props.filterableOnly
          ? (field, collection, relations) =>
              isFilterableSchemaField(collection, field, relations)
          : undefined),
      reachableRelatedCollection: props.reachableRelatedCollection,
    })
    const [label, rootNodes] = await Promise.all([
      fetchCollectionLabel(props.collection).catch(() => props.collection),
      highlightedPath.value
        ? session.ensurePath(highlightedPath.value)
        : session.loadRoot(),
    ])
    if (token !== loadToken) return
    collectionLabel.value = label
    nodes.value = rootNodes
    const nextExpanded: Record<string, boolean> = {}
    for (const ancestor of ancestorPaths(highlightedPath.value)) {
      nextExpanded[ancestor] = true
    }
    expandedKeys.value = nextExpanded
    await nextTick()
    document
      .querySelector('.related-field-picker__row--active')
      ?.scrollIntoView({ block: 'nearest' })
  } catch (err) {
    if (token !== loadToken) return
    error.value =
      err instanceof Error
        ? err.message
        : t('tableSettings.relatedFieldPickerLoadError', 'Failed to load fields.')
  } finally {
    if (token === loadToken) loading.value = false
  }
}

async function loadSearchScope(): Promise<void> {
  if (!session) return
  const token = loadToken
  loading.value = true
  try {
    const nextNodes = await session.expandRemaining()
    if (token !== loadToken) return
    nodes.value = nextNodes
    expandedKeys.value = collectExpandableKeys(nextNodes)
  } catch (err) {
    if (token !== loadToken) return
    error.value =
      err instanceof Error
        ? err.message
        : t('tableSettings.relatedFieldPickerLoadError', 'Failed to load fields.')
  } finally {
    if (token === loadToken) loading.value = false
  }
}

function collectExpandableKeys(
  list: RelatedFieldTreeNode[],
  keys: Record<string, boolean> = {},
): Record<string, boolean> {
  for (const node of list) {
    if (node.expandable && node.childrenLoaded) keys[node.key] = true
    if (node.children.length) collectExpandableKeys(node.children, keys)
  }
  return keys
}

async function toggleExpand(node: RelatedFieldTreeNode): Promise<void> {
  if (!node.expandable || !session) return
  if (expandedKeys.value[node.key]) {
    const next = { ...expandedKeys.value }
    delete next[node.key]
    expandedKeys.value = next
    return
  }

  if (!node.childrenLoaded) {
    loading.value = true
    try {
      nodes.value = await session.expand(node.key)
    } catch (err) {
      error.value =
        err instanceof Error
          ? err.message
          : t('tableSettings.relatedFieldPickerLoadError', 'Failed to load fields.')
      return
    } finally {
      loading.value = false
    }
  }

  expandedKeys.value = { ...expandedKeys.value, [node.key]: true }
  highlightedPath.value = node.key
}

function canSelectNode(node: RelatedFieldTreeNode): boolean {
  const target = String(props.reachableRelatedCollection || '').trim()
  if (!target) return true
  return String(node.relatedCollection || '').trim().toLowerCase() === target.toLowerCase()
}

function selectNode(node: RelatedFieldTreeNode): void {
  highlightedPath.value = node.key
  if (!props.selectable) return
  if (!canSelectNode(node)) {
    if (node.expandable) void toggleExpand(node)
    return
  }
  emit('select', node.value)
}

function addNode(node: RelatedFieldTreeNode): void {
  if (excludedPathSet.value.has(node.key)) return
  emit('add', node)
}

function onRowDragStart(event: DragEvent, node: RelatedFieldTreeNode): void {
  if (!props.draggable) return
  event.dataTransfer?.setData('text/plain', node.value)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy'
  emit('dragStart', node)
}

function onRowDragEnd(): void {
  if (!props.draggable) return
  emit('dragEnd')
}

function goToBreadcrumb(path: string): void {
  highlightedPath.value = path
  if (!path) return
  const next = { ...expandedKeys.value }
  for (const ancestor of ancestorPaths(path)) {
    next[ancestor] = true
  }
  next[path] = true
  expandedKeys.value = next
}

defineExpose({
  findNode: (path: string) => findNode(nodes.value, path),
})
</script>

<template>
  <div
    class="related-field-picker flex w-full min-w-0 flex-col gap-2 min-h-0"
    :class="{ 'related-field-picker--fill': fill, 'related-field-picker--standard': !compact }"
  >
    <nav
      v-if="showBreadcrumbs"
      class="related-field-picker__crumbs flex flex-wrap items-center gap-1"
      :class="compact ? 'text-[0.8rem]' : 'text-base'"
      :aria-label="t('tableSettings.relatedFieldPickerPath', 'Field path')"
    >
      <template v-for="(crumb, index) in breadcrumbs" :key="crumb.path || 'root'">
        <span v-if="index > 0" class="text-muted-color">/</span>
        <button
          type="button"
          class="related-field-picker__crumb"
          @click="goToBreadcrumb(crumb.path)"
        >
          {{ crumb.label }}
        </button>
      </template>
    </nav>

    <label
      v-if="!writableOnly"
      class="inline-flex items-center gap-2"
      :class="compact ? 'text-[0.8rem]' : 'text-base'"
    >
      <Checkbox
        v-model="showSystemFields"
        binary
        :input-id="`related-field-tree-show-system-${collection}-${selectable ? 'select' : 'add'}`"
      />
      <span>{{ t('tableSettings.showSystemFields', 'Show system fields') }}</span>
    </label>

    <IconField>
      <InputIcon class="pi pi-search" />
      <InputText
        v-model="searchQuery"
        :size="controlSize"
        fluid
        :placeholder="t('tableSettings.relatedFieldPickerSearch', 'Search fields...')"
      />
    </IconField>

    <p v-if="error" class="m-0 text-red-500" :class="compact ? 'text-[0.8rem]' : 'text-base'">{{ error }}</p>
    <p v-else-if="loading && visibleRows.length === 0" class="m-0 text-muted-color" :class="compact ? 'text-[0.8rem]' : 'text-base'">
      {{ t('common.loadingDetails', 'Loading details...') }}
    </p>
    <p
      v-else-if="visibleRows.length === 0"
      class="m-0 text-muted-color"
      :class="compact ? 'text-[0.8rem]' : 'text-base'"
    >
      {{
        hasLoadedNodes
          ? t('tableSettings.relatedFieldPickerEmpty', 'No matching fields.')
          : emptyMessage || t('tableSettings.relatedFieldPickerEmpty', 'No matching fields.')
      }}
    </p>

    <div v-else class="related-field-picker__list">
      <div
        v-for="row in visibleRows"
        :key="row.node.key"
        class="related-field-picker__row"
        :class="{
          'related-field-picker__row--active': highlightedPath === row.node.key,
          'related-field-picker__row--draggable': draggable,
        }"
        :style="{ paddingLeft: `${0.4 + row.depth * 0.9}rem` }"
        :draggable="draggable"
        @dragstart="onRowDragStart($event, row.node)"
        @dragend="onRowDragEnd"
      >
        <button
          v-if="row.node.expandable"
          type="button"
          class="related-field-picker__expand"
          :aria-expanded="Boolean(expandedKeys[row.node.key])"
          :aria-label="
            expandedKeys[row.node.key]
              ? t('tableSettings.relatedFieldPickerCollapse', 'Collapse')
              : t('tableSettings.relatedFieldPickerExpand', 'Expand')
          "
          @click.stop="toggleExpand(row.node)"
        >
          {{ expandedKeys[row.node.key] ? '▾' : '▸' }}
        </button>
        <span v-else class="related-field-picker__expand-spacer" />
        <button
          type="button"
          class="related-field-picker__select"
          @click="selectNode(row.node)"
        >
          <span class="truncate">{{ row.node.label }}</span>
          <span v-if="showApiName" class="related-field-picker__api truncate">{{ row.node.field }}</span>
        </button>
        <slot name="row-actions" :node="row.node" :add="() => addNode(row.node)">
          <Button
            v-if="!selectable && !excludedPathSet.has(row.node.key)"
            icon="pi pi-plus"
            :size="controlSize"
            text
            rounded
            severity="secondary"
            :aria-label="t('common.add', 'Add')"
            draggable="false"
            @dragstart.stop.prevent
            @click.stop="addNode(row.node)"
          />
        </slot>
      </div>
    </div>
  </div>
</template>

<style scoped>
.related-field-picker {
  width: 100%;
}

.related-field-picker--fill {
  min-height: 0;
  height: 100%;
  flex: 1 1 auto;
}

.related-field-picker__list {
  width: 100%;
  max-height: min(22rem, 55vh);
  overflow: auto;
  border: 1px solid var(--app-border, rgba(55, 53, 47, 0.12));
  border-radius: 8px;
}

.related-field-picker--fill .related-field-picker__list {
  max-height: none;
  flex: 1 1 auto;
  min-height: 0;
}

.related-field-picker__row {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  min-width: 0;
  padding-right: 0.35rem;
}

.related-field-picker__row--active {
  background: rgba(55, 53, 47, 0.06);
}

.related-field-picker__row--draggable {
  cursor: grab;
}

.related-field-picker__row--draggable:active {
  cursor: grabbing;
}

.related-field-picker__expand,
.related-field-picker__crumb,
.related-field-picker__select {
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.related-field-picker__expand,
.related-field-picker__expand-spacer {
  flex: 0 0 1.25rem;
  width: 1.25rem;
  text-align: center;
}

.related-field-picker__select {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
  flex: 1 1 auto;
  min-width: 0;
  padding: 0.4rem 0.2rem;
  text-align: left;
}

.related-field-picker__api {
  color: var(--app-text-muted, rgba(55, 53, 47, 0.55));
  font-size: 0.72rem;
}

.related-field-picker--standard,
.related-field-picker--standard .related-field-picker__select {
  font-size: 1rem;
}

.related-field-picker--standard .related-field-picker__api {
  font-size: 0.875rem;
}

.related-field-picker__crumb {
  padding: 0;
  color: var(--app-text-muted, rgba(55, 53, 47, 0.7));
}

.related-field-picker__crumb:hover,
.related-field-picker__select:hover {
  color: inherit;
}
</style>
