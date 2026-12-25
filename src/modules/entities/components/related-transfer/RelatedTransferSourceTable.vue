<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DataTableColumnConfig } from '@/interfaces'
import {
  loadRelatedTransferSourceColumnWidths,
  saveRelatedTransferSourceColumnWidths,
} from '@/core/relatedTransferSourceColumnWidths'

const ADD_COLUMN_KEY = '__add'

const props = defineProps<{
  items: Record<string, unknown>[]
  columns: DataTableColumnConfig[]
  loading: boolean
  scrollHeight: string
  sortField?: string
  sortOrder: 1 | -1
  emptyMessage: string
  existingDuplicateValues: Set<string>
  sourcePrimaryKey: string
  submitting: boolean
  addLabel: string
  sourceDisplayValue: (item: Record<string, unknown>, field: string) => string
  isNumericSourceField: (field: string) => boolean
  sourceValue: (row: Record<string, unknown> | undefined, field: string) => string | number | null
  columnWidthStorageKey?: string
}>()

const emit = defineEmits<{
  sort: [event: { sortField?: string | ((item: unknown) => string) | null; sortOrder?: 1 | -1 | 0 | null }]
  add: [item: Record<string, unknown>]
}>()

const columnWidthOverrides = ref<Record<string, number>>({})
const tableLayoutWidthPx = ref<number | null>(null)

function isAddDisabled(item: Record<string, unknown>): boolean {
  return props.existingDuplicateValues.has(
    String(props.sourceValue(item, props.sourcePrimaryKey) ?? ''),
  ) || props.submitting
}

function numericCellStyle(field: string): Record<string, string> | undefined {
  if (!props.isNumericSourceField(field)) return undefined
  return { textAlign: 'right' }
}

/**
 * Balanced defaults under table-layout:fixed. Nested Item fields (Code /
 * Description) used to leave only the first column fluid, so Code swallowed
 * the panel. Users can drag-resize afterward.
 */
function defaultColumnMinWidth(field: string): string {
  if (props.isNumericSourceField(field)) return '5.5rem'
  const root = field.split('.').pop() || field
  if (/^code$/i.test(root)) return '8rem'
  if (/desc|name|label|title/i.test(root)) return '10rem'
  return '8rem'
}

function defaultColumnWidth(field: string): string {
  if (props.isNumericSourceField(field)) return '7rem'
  const root = field.split('.').pop() || field
  if (/^code$/i.test(root)) return '11rem'
  if (/desc|name|label|title/i.test(root)) return '16rem'
  return '12rem'
}

function columnWidthStyle(field: string): Record<string, string> {
  const override = columnWidthOverrides.value[field]
  const style: Record<string, string> = {
    minWidth: defaultColumnMinWidth(field),
  }
  if (override) {
    const px = `${override}px`
    style.width = px
    style.maxWidth = px
    return style
  }
  style.width = defaultColumnWidth(field)
  return style
}

const addColumnStyle = computed(() => {
  const override = columnWidthOverrides.value[ADD_COLUMN_KEY]
  if (!override) return { width: '5rem', minWidth: '5rem' }
  const px = `${override}px`
  return { width: px, minWidth: '5rem', maxWidth: px }
})

const tableStyle = computed(() => {
  const width = tableLayoutWidthPx.value
  if (width && width > 0) {
    const px = `${Math.round(width)}px`
    return { tableLayout: 'fixed', width: px, minWidth: px }
  }
  return { tableLayout: 'fixed', width: '100%' }
})

function restoreColumnWidths(): void {
  const stored = loadRelatedTransferSourceColumnWidths(props.columnWidthStorageKey ?? '')
  columnWidthOverrides.value = stored.widths
  tableLayoutWidthPx.value = stored.tableWidth ?? null
}

function persistColumnWidths(): void {
  saveRelatedTransferSourceColumnWidths(props.columnWidthStorageKey ?? '', {
    widths: columnWidthOverrides.value,
    tableWidth: tableLayoutWidthPx.value ?? undefined,
  })
}

function handleColumnResizeEnd(event: {
  element?: HTMLElement | null
  delta?: number
}): void {
  const th = event?.element ?? null
  if (!th) return

  const headers = th.parentElement
    ? Array.from(th.parentElement.children).filter(
        (node): node is HTMLElement => node instanceof HTMLElement,
      )
    : []
  if (headers.length === 0) return

  const next = { ...columnWidthOverrides.value }
  props.columns.forEach((column, index) => {
    const header = headers[index]
    if (!(header instanceof HTMLElement)) return
    const width = Math.round(header.getBoundingClientRect().width)
    if (width < 40) return
    next[column.field] = width
  })
  const addHeader = headers[props.columns.length]
  if (addHeader instanceof HTMLElement) {
    const addWidth = Math.round(addHeader.getBoundingClientRect().width)
    if (addWidth >= 40) next[ADD_COLUMN_KEY] = addWidth
  }

  columnWidthOverrides.value = next
  tableLayoutWidthPx.value = Math.round(
    headers.reduce((sum, header) => sum + header.getBoundingClientRect().width, 0),
  )
  persistColumnWidths()
}

watch(
  () => props.columnWidthStorageKey,
  () => {
    restoreColumnWidths()
  },
  { immediate: true },
)
</script>

<template>
  <DataTable
    :value="items"
    size="small"
    :loading="loading"
    scrollable
    :scroll-height="scrollHeight"
    lazy
    :sort-field="sortField"
    :sort-order="sortOrder"
    :empty-message="emptyMessage"
    resizable-columns
    column-resize-mode="expand"
    :table-style="tableStyle"
    class="related-transfer-source-table"
    @sort="emit('sort', $event)"
    @column-resize-end="handleColumnResizeEnd"
  >
    <Column
      v-for="column in columns"
      :key="column.field"
      :field="column.field"
      sortable
      :header-style="numericCellStyle(column.field)"
      :body-style="numericCellStyle(column.field)"
      :style="columnWidthStyle(column.field)"
    >
      <template #header>
        <span
          class="block w-full"
          :class="isNumericSourceField(column.field) ? 'text-right tabular-nums' : undefined"
        >
          {{ column.header }}
        </span>
      </template>
      <template #body="{ data }">
        <span
          class="block w-full truncate"
          :class="isNumericSourceField(column.field) ? 'text-right tabular-nums' : undefined"
        >
          {{ sourceDisplayValue(data, column.field) }}
        </span>
      </template>
    </Column>
    <Column header="" :style="addColumnStyle">
      <template #body="{ data }">
        <Button
          :label="addLabel"
          size="small"
          text
          :disabled="isAddDisabled(data)"
          @click="emit('add', data)"
        />
      </template>
    </Column>
  </DataTable>
</template>

<style scoped>
.related-transfer-source-table :deep(.p-datatable-table) {
  table-layout: fixed;
}

.related-transfer-source-table :deep(.p-datatable-thead > tr > th),
.related-transfer-source-table :deep(.p-datatable-tbody > tr > td) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.related-transfer-source-table :deep(.p-datatable-column-resizer) {
  cursor: col-resize;
  width: 0.5rem;
}
</style>
