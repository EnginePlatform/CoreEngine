<script setup lang="ts">
import type { DataTableColumnConfig } from '@/interfaces'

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
}>()

const emit = defineEmits<{
  sort: [event: { sortField?: string | ((item: unknown) => string) | null; sortOrder?: 1 | -1 | 0 | null }]
  add: [item: Record<string, unknown>]
}>()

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
function columnWidthStyle(field: string): string | undefined {
  if (props.isNumericSourceField(field)) {
    return 'width: 7rem; min-width: 5.5rem'
  }
  const root = field.split('.').pop() || field
  if (/^code$/i.test(root)) {
    return 'width: 11rem; min-width: 8rem'
  }
  if (/desc|name|label|title/i.test(root)) {
    return 'width: 16rem; min-width: 10rem'
  }
  return 'width: 12rem; min-width: 8rem'
}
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
    table-style="table-layout: fixed; width: 100%"
    class="related-transfer-source-table"
    @sort="emit('sort', $event)"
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
    <Column header="" style="width: 5rem; min-width: 5rem">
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
  width: 100%;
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
