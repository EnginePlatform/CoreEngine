<script lang="ts">
export default {
  name: 'CrmDataTableGrid',
}
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Dropdown as FloatingDropdown } from 'floating-vue'
import type { RouteLocationRaw } from 'vue-router'
import { RouterLink } from 'vue-router'
import Button from 'openvue/button'
import Column from 'openvue/column'
import DataTable from 'openvue/datatable'
import CompactRecordTooltip from '@/modules/entities/components/CompactRecordTooltip.vue'
import CrmHtmlCell from '@/core/ui-kit/CrmHtmlCell.vue'
import {
  coerceBooleanDisplayValue,
  isBooleanColumn,
  isHtmlEditorColumn,
} from '@/core/fieldHelpers'
import { useTranslation } from '@/core/translation'
import type { LayoutFieldChildLookup } from '@/interfaces/config'
import type { PrimeVueComponentType } from '@/interfaces/entities'

export type CrmDataTableGridColumn = {
  field: string
  header: string
  component?: PrimeVueComponentType
  relatedCollection?: string
  template?: string
  format?: string
  autoRecordId?: boolean
  recordLink?: boolean
  valueCollection?: string
  inlineEditable?: boolean
  childLookup?: LayoutFieldChildLookup | null
  numberDisplay?: {
    prefix?: string
    suffix?: string
    decimalPlaces?: number
  } | null
}

export type CrmDataTableEditRequest = {
  row: Record<string, unknown>
  column: CrmDataTableGridColumn
  cellRect: DOMRect
  event: MouseEvent
}

const props = defineProps<{
  columnLayoutKey: number
  tableRows: Record<string, unknown>[]
  displayedColumns: CrmDataTableGridColumn[]
  managedPrimaryKey: string
  loading?: boolean
  lazy?: boolean
  paginator?: boolean
  activeRowsPerPage: number
  isCompact?: boolean
  /** Salesforce-style leftmost record index (1-based within loaded rows). */
  showRowNumbers?: boolean
  /** Added to the 0-based body index (e.g. paginator page offset). */
  rowNumberOffset?: number
  isSelectionEnabled?: boolean
  isMultipleSelection?: boolean
  selection: Record<string, unknown> | Record<string, unknown>[] | null
  expandedRowGroups: unknown[]
  isRowGroupingActive?: boolean
  groupExpandable?: boolean
  activeGroupField?: string | null
  effectiveSortField?: string | null
  effectiveSortOrder?: 1 | -1 | null
  sortableColumns?: boolean
  reorderableColumns?: boolean
  resizableColumns?: boolean
  rowDraggable?: boolean
  rowDragDisabled?: boolean
  canDragRows?: boolean
  showDeleteButton?: boolean
  emptyMessage: string
  /** Table layout style from parent (pixel width after resize). */
  tableStyle?: Record<string, string>
  formatGroupHeader: (row: Record<string, unknown>) => string
  resolveColumnKey: (column: CrmDataTableGridColumn) => string
  columnStyle: (column: CrmDataTableGridColumn) => Record<string, string>
  isNumericColumn?: (column: CrmDataTableGridColumn) => boolean
  resolveCellValue: (row: Record<string, unknown>, column: CrmDataTableGridColumn) => unknown
  formatValue: (value: unknown, column: CrmDataTableGridColumn) => string
  formatCellTitle?: (value: unknown, column: CrmDataTableGridColumn) => string
  canLinkM2OCell: (column: CrmDataTableGridColumn, value: unknown) => boolean
  relatedRecordRoute: (
    column: CrmDataTableGridColumn,
    value: unknown,
  ) => RouteLocationRaw | null
  compactTooltipState: (
    column: CrmDataTableGridColumn,
    value: unknown,
  ) => { loading: boolean; error: string | null; runtime: unknown } | null
  loadCompactTooltip: (column: CrmDataTableGridColumn, value: unknown) => void
  isCellInlineEditable: (
    row: Record<string, unknown>,
    column: CrmDataTableGridColumn,
  ) => boolean
}>()

const emit = defineEmits<{
  'update:selection': [row: Record<string, unknown> | Record<string, unknown>[] | null]
  'update:expandedRowGroups': [groups: unknown[]]
  sort: [event: unknown]
  'column-reorder': [event: unknown]
  'column-resize-end': [event: { element?: HTMLElement | null; delta?: number }]
  'row-select': [event: unknown]
  'row-unselect': [event: unknown]
  'edit-request': [payload: CrmDataTableEditRequest]
  'row-drag-start': [payload: { row: Record<string, unknown>; event: DragEvent }]
  'row-drag-end': [payload: { row: Record<string, unknown>; event: DragEvent }]
  'open-action-menu': [payload: { event: Event; row: Record<string, unknown> }]
}>()

const { t } = useTranslation()

/** Client paginator page start index (lazy lists keep 0 — rows are already sliced). */
const paginatorFirst = ref(0)

/**
 * Never force minWidth:100% — that makes the table fill the viewport and the
 * browser redistributes free space into unfixed siblings (and width:auto
 * action columns) whenever one column is resized.
 */
const resolvedTableStyle = computed(() =>
  props.tableStyle && Object.keys(props.tableStyle).length
    ? props.tableStyle
    : { width: 'max-content' },
)

watch(
  () => [props.paginator, props.lazy, props.activeRowsPerPage, props.tableRows.length] as const,
  () => {
    if (!props.paginator || props.lazy) {
      paginatorFirst.value = 0
      return
    }
    const maxFirst = Math.max(0, props.tableRows.length - 1)
    if (paginatorFirst.value > maxFirst) {
      paginatorFirst.value = 0
    }
  },
)

function handlePage(event: { first?: number }): void {
  paginatorFirst.value = typeof event.first === 'number' ? event.first : 0
}

function measureCellRect(event: Event): DOMRect {
  const target = event.currentTarget ?? event.target
  if (target instanceof Element) {
    // Prefer the editable cell chrome so the overlay matches the hover target,
    // not the full padded <td> (which left empty space under small inputs).
    const cell = target.closest('.crm-data-table__cell')
    if (cell instanceof HTMLElement) {
      return cell.getBoundingClientRect()
    }
    const td = target.closest('td')
    if (td instanceof HTMLElement) {
      return td.getBoundingClientRect()
    }
  }
  if (target instanceof HTMLElement) {
    return target.getBoundingClientRect()
  }
  return new DOMRect(0, 0, 120, 32)
}

function handleCellMouseDown(
  row: Record<string, unknown>,
  column: CrmDataTableGridColumn,
  event: MouseEvent,
): void {
  const target = event.target
  if (target instanceof Element && target.closest('a, button, input, textarea, .p-checkbox')) {
    return
  }
  if (!props.isCellInlineEditable(row, column)) return
  event.stopPropagation()
}

function emitEditRequest(
  row: Record<string, unknown>,
  column: CrmDataTableGridColumn,
  event: MouseEvent,
): void {
  emit('edit-request', {
    row,
    column,
    cellRect: measureCellRect(event),
    event,
  })
}

function handleCellClick(
  row: Record<string, unknown>,
  column: CrmDataTableGridColumn,
  event: MouseEvent,
): void {
  const target = event.target
  if (target instanceof Element && target.closest('a, button, input, textarea, .p-checkbox')) {
    return
  }
  if (!props.isCellInlineEditable(row, column)) return
  event.stopPropagation()
  emitEditRequest(row, column, event)
}

function handleEditButton(
  row: Record<string, unknown>,
  column: CrmDataTableGridColumn,
  event: MouseEvent,
): void {
  event.stopPropagation()
  event.preventDefault()
  emitEditRequest(row, column, event)
}

function rowNumberLabel(index: number): number {
  const pageOffset =
    props.paginator && !props.lazy ? paginatorFirst.value : 0
  return (props.rowNumberOffset ?? 0) + pageOffset + index + 1
}
</script>

<template>
  <DataTable
    :key="columnLayoutKey"
    :expanded-row-groups="expandedRowGroups"
    :selection="selection"
    :value="tableRows"
    :data-key="managedPrimaryKey"
    :selection-mode="
      isMultipleSelection ? 'multiple' : isSelectionEnabled ? 'single' : undefined
    "
    :meta-key-selection="false"
    :loading="loading"
    scrollable
    :scrollHeight="isCompact ? undefined : 'flex'"
    class="crm-data-table"
    :class="{
      'crm-data-table--selectable': isSelectionEnabled,
      'crm-data-table--compact': isCompact,
    }"
    size="small"
    striped-rows
    :lazy="lazy"
    :paginator="paginator && !lazy"
    :rows="activeRowsPerPage"
    :custom-sort="isRowGroupingActive || !lazy"
    :sort-field="effectiveSortField ?? undefined"
    :sort-order="effectiveSortOrder ?? undefined"
    :row-group-mode="isRowGroupingActive ? 'subheader' : undefined"
    :group-rows-by="activeGroupField ?? undefined"
    :expandable-row-groups="isRowGroupingActive && groupExpandable !== false"
    :reorderable-columns="reorderableColumns"
    :resizable-columns="resizableColumns"
    column-resize-mode="expand"
    :table-style="resolvedTableStyle"
    @update:expanded-row-groups="emit('update:expandedRowGroups', $event as unknown[])"
    @update:selection="emit('update:selection', $event)"
    @sort="emit('sort', $event)"
    @column-reorder="emit('column-reorder', $event)"
    @column-resize-end="emit('column-resize-end', $event)"
    @row-select="emit('row-select', $event)"
    @row-unselect="emit('row-unselect', $event)"
    @page="handlePage"
  >
    <template v-if="isRowGroupingActive" #groupheader="{ data }">
      <span class="crm-data-table__group-header-label">{{ formatGroupHeader(data) }}</span>
    </template>
    <Column
      v-if="rowDraggable"
      column-key="row-drag"
      :reorderable-column="false"
      header=""
      style="width: 3.5rem; min-width: 3.5rem"
    >
      <template #body="{ data }">
        <Button
          type="button"
          icon="pi pi-arrows-alt"
          size="small"
          text
          severity="secondary"
          class="crm-data-table__drag-handle"
          :disabled="rowDragDisabled"
          :draggable="canDragRows"
          :aria-label="t('datatable.dragRow', 'Drag row')"
          @click.stop
          @dragstart="emit('row-drag-start', { row: data, event: $event })"
          @dragend="emit('row-drag-end', { row: data, event: $event })"
        />
      </template>
    </Column>
    <Column
      v-if="showRowNumbers"
      column-key="row-number"
      :reorderable-column="false"
      header=""
      header-class="crm-data-table__row-number-header"
      body-class="crm-data-table__row-number-body"
      header-style="width: 2.75rem; min-width: 2.75rem; max-width: 3.25rem"
      style="width: 2.75rem; min-width: 2.75rem; max-width: 3.25rem"
    >
      <template #body="{ index }">
        <span
          class="crm-data-table__row-number"
          :aria-label="
            t('datatable.rowNumberAria', 'Row {n}', { n: rowNumberLabel(index) })
          "
        >
          {{ rowNumberLabel(index) }}
        </span>
      </template>
    </Column>
    <Column
      v-if="isMultipleSelection"
      selection-mode="multiple"
      column-key="row-selection"
      :reorderable-column="false"
      header-style="width: 3rem"
      style="width: 3rem"
    />
    <Column
      v-for="column in displayedColumns"
      :key="resolveColumnKey(column)"
      :column-key="resolveColumnKey(column)"
      :field="column.field"
      :sortable="sortableColumns"
      :reorderable-column="!column.autoRecordId"
      :align="isNumericColumn?.(column) ? 'right' : undefined"
      :align-header="isNumericColumn?.(column) ? 'right' : undefined"
      :header-style="columnStyle(column)"
      :style="columnStyle(column)"
    >
      <template #header>
        <span
          class="crm-data-table__header-label"
          :title="column.header"
        >
          {{ column.header }}
        </span>
      </template>
      <template #body="{ data }">
        <slot
          name="cell"
          :row="data"
          :column="column"
          :value="resolveCellValue(data, column)"
        >
          <div
            class="crm-data-table__cell"
            :class="{
              'crm-data-table__cell--editable': isCellInlineEditable(data, column),
              'crm-data-table__cell--numeric': isNumericColumn?.(column),
            }"
            @mousedown="handleCellMouseDown(data, column, $event)"
            @click="handleCellClick(data, column, $event)"
          >
            <FloatingDropdown
              v-if="canLinkM2OCell(column, resolveCellValue(data, column))"
              theme="compact-record"
              placement="top-start"
              :distance="8"
              :delay="{ show: 250, hide: 150 }"
              :triggers="['hover', 'focus']"
              :popper-triggers="['hover']"
              @show="loadCompactTooltip(column, resolveCellValue(data, column))"
            >
              <RouterLink
                v-if="relatedRecordRoute(column, resolveCellValue(data, column))"
                :to="relatedRecordRoute(column, resolveCellValue(data, column))!"
                class="crm-data-table__m2o"
                @click.stop
              >
                {{ formatValue(resolveCellValue(data, column), column) }}
              </RouterLink>

              <template #popper>
                <CompactRecordTooltip
                  :loading="
                    compactTooltipState(column, resolveCellValue(data, column))?.loading ?? false
                  "
                  :error="
                    compactTooltipState(column, resolveCellValue(data, column))?.error ?? null
                  "
                  :runtime="
                    (compactTooltipState(column, resolveCellValue(data, column))?.runtime as any)
                  "
                />
              </template>
            </FloatingDropdown>
            <CrmHtmlCell
              v-else-if="isHtmlEditorColumn(column) && !column.recordLink"
              :html="String(resolveCellValue(data, column) ?? '')"
            />
            <Checkbox
              v-else-if="isBooleanColumn(column)"
              class="crm-data-table__cell-checkbox"
              :model-value="coerceBooleanDisplayValue(resolveCellValue(data, column))"
              binary
              :tabindex="-1"
              :aria-label="column.header || column.field"
            />
            <span
              v-else
              class="crm-data-table__cell-text"
              :title="
                (formatCellTitle ?? formatValue)(
                  resolveCellValue(data, column),
                  column,
                )
              "
            >
              {{ formatValue(resolveCellValue(data, column), column) }}
            </span>
            <Button
              v-if="isCellInlineEditable(data, column)"
              type="button"
              icon="pi pi-pencil"
              text
              rounded
              size="small"
              severity="secondary"
              class="crm-data-table__cell-edit"
              :aria-label="
                t('datatable.editCellAria', 'Edit {field}', {
                  field: column.header || column.field,
                })
              "
              :title="t('datatable.editCell', 'Edit')"
              @mousedown.stop
              @click="handleEditButton(data, column, $event)"
            />
          </div>
        </slot>
      </template>
    </Column>

    <Column
      v-if="$slots.actions"
      column-key="actions"
      :reorderable-column="false"
      header=""
      header-style="width: 6.5rem; min-width: 6.5rem; max-width: 6.5rem"
      style="width: 6.5rem; min-width: 6.5rem; max-width: 6.5rem"
    >
      <template #body="{ data }">
        <slot name="actions" :row="data" />
      </template>
    </Column>

    <Column
      v-if="showDeleteButton"
      column-key="record-actions"
      :reorderable-column="false"
      header=""
      header-style="width: 3.5rem; min-width: 3.5rem; max-width: 3.5rem"
      style="width: 3.5rem; min-width: 3.5rem; max-width: 3.5rem"
    >
      <template #body="{ data }">
        <Button
          type="button"
          icon="pi pi-ellipsis-v"
          size="small"
          severity="secondary"
          outlined
          class="crm-data-table__actions-button"
          :aria-label="t('datatable.actions', 'Record actions')"
          aria-haspopup="true"
          aria-controls="overlay_menu"
          @click.stop="emit('open-action-menu', { event: $event, row: data })"
        />
      </template>
    </Column>

    <template #empty>
      <span class="crm-data-table__empty">{{ emptyMessage }}</span>
    </template>
  </DataTable>
</template>

<style scoped>
.crm-data-table--selectable :deep(.p-datatable-tbody > tr) {
  cursor: pointer;
}

.crm-data-table__row-number {
  color: var(--p-surface-500, #64748b);
  display: block;
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  line-height: 1.25;
  text-align: right;
  user-select: none;
  width: 100%;
}

.crm-data-table :deep(.crm-data-table__row-number-header),
.crm-data-table :deep(.crm-data-table__row-number-body) {
  padding-left: 0.35rem;
  padding-right: 0.5rem;
}

.crm-data-table :deep(.p-datatable-thead > tr > th) {
  overflow: hidden;
  white-space: nowrap;
}

.crm-data-table :deep(.p-datatable-column-header-content) {
  align-items: center;
  display: flex;
  gap: 0.25rem;
  min-width: 0;
  overflow: hidden;
  width: 100%;
}

.crm-data-table__header-label {
  display: block;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.crm-data-table :deep(.p-datatable-sort-icon),
.crm-data-table :deep(.p-sortable-column-icon) {
  flex-shrink: 0;
}

.crm-data-table :deep(.p-datatable-column-resizer) {
  /* Sit above full-width header content; otherwise wide columns (e.g. References)
   * swallow pointer events and the drag handle is unreachable. */
  cursor: col-resize;
  width: 0.75rem;
  z-index: 3;
}

.crm-data-table :deep(.p-datatable-tbody > tr > td) {
  white-space: nowrap;
}

.crm-data-table__cell {
  align-items: center;
  display: flex;
  gap: 0.2rem;
  min-height: 1.65rem;
  min-width: 0;
  position: relative;
  width: 100%;
}

.crm-data-table__cell--numeric {
  justify-content: flex-end;
}

.crm-data-table__cell--numeric .crm-data-table__cell-text {
  text-align: right;
}

.crm-data-table__cell-text {
  display: block;
  max-width: 100%;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.crm-data-table__cell-checkbox {
  flex-shrink: 0;
  pointer-events: none;
}

.crm-data-table__cell--editable {
  border-radius: 4px;
  cursor: pointer;
  /* Room for absolute pencil so values keep the same alignment as read-only. */
  margin: -0.15rem -0.2rem;
  padding: 0.15rem 1.75rem 0.15rem 0.2rem;
}

.crm-data-table__cell--editable:hover {
  background: var(--app-hover, var(--p-content-hover-background, #f8fafc));
  box-shadow: inset 0 0 0 1px var(--p-primary-200, #99f6e4);
}

.crm-data-table__cell-edit {
  flex-shrink: 0;
  height: 1.5rem;
  opacity: 0;
  padding: 0;
  position: absolute;
  right: 0.1rem;
  top: 50%;
  transform: translateY(-50%);
  width: 1.5rem;
}

.crm-data-table__cell--editable:hover .crm-data-table__cell-edit,
.crm-data-table__cell--editable:focus-within .crm-data-table__cell-edit {
  opacity: 1;
}

.crm-data-table__group-header-label {
  color: var(--app-text, var(--p-text-color));
  font-size: 0.875rem;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.crm-data-table__m2o {
  color: var(--p-primary-color);
  font-weight: 600;
  text-decoration: none;
}

.crm-data-table__m2o:hover {
  text-decoration: underline;
}

.crm-data-table__drag-handle {
  cursor: grab;
}

.crm-data-table__drag-handle:active {
  cursor: grabbing;
}

.crm-data-table__actions-button {
  background: var(--app-hover, var(--p-content-hover-background));
  border-color: var(--p-primary-color);
  color: var(--p-primary-color);
  font-weight: 700;
}

.crm-data-table__actions-button:hover {
  background: var(--p-highlight-background);
  border-color: var(--p-primary-color);
  color: var(--p-primary-color);
}
</style>
