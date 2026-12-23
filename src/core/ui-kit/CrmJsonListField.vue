<script lang="ts">
export default {
  name: 'CrmJsonListField',
  inheritAttrs: false,
}
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { VueDraggableNext } from 'vue-draggable-next'
import {
  createEmptyJsonListRow,
  normalizeJsonListValue,
  type JsonListColumn,
  type JsonListRow,
} from '@/core/jsonField'
import { useTranslation } from '@/core/translation'

interface EditableJsonListRow {
  key: string
  values: JsonListRow
}

const props = withDefaults(
  defineProps<{
    modelValue?: unknown
    columns?: JsonListColumn[]
    disabled?: boolean
    readonly?: boolean
    inputId?: string
  }>(),
  {
    modelValue: undefined,
    columns: () => [],
    disabled: false,
    readonly: false,
    inputId: undefined,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: JsonListRow[]]
}>()

const { t } = useTranslation()

const columns = computed(() =>
  (props.columns ?? []).filter((col) => Boolean(col?.name?.trim())),
)

const locked = computed(() => props.disabled || props.readonly)

/** Writable copy — computed lists break vue-draggable-next Sortable clone. */
const localRows = ref<EditableJsonListRow[]>([])
let nextRowKey = 1
let lastColumnsSignature = ''

function columnsSignature(cols: JsonListColumn[]): string {
  return cols.map((col) => `${col.name}:${col.type}`).join('|')
}

function valuesSignature(rows: JsonListRow[]): string {
  return JSON.stringify(rows)
}

function localValues(): JsonListRow[] {
  return localRows.value.map((row) => ({ ...row.values }))
}

function createEditableRow(values: JsonListRow): EditableJsonListRow {
  nextRowKey += 1
  return { key: `json-list-row-${nextRowKey}`, values: { ...values } }
}

function syncLocalRows(): void {
  const nextValues = normalizeJsonListValue(props.modelValue, columns.value)
  const nextColumnsSignature = columnsSignature(columns.value)
  if (
    nextColumnsSignature === lastColumnsSignature &&
    valuesSignature(nextValues) === valuesSignature(localValues())
  ) {
    return
  }
  lastColumnsSignature = nextColumnsSignature
  localRows.value = nextValues.map((values) => createEditableRow(values))
}

watch(
  [() => props.modelValue, columns],
  () => {
    syncLocalRows()
  },
  { immediate: true, deep: true },
)

function emitRows(next: JsonListRow[]): void {
  if (locked.value) return
  emit('update:modelValue', normalizeJsonListValue(next, columns.value))
}

function emitLocalRows(): void {
  emitRows(localValues())
}

function updateCell(
  rowIndex: number,
  columnName: string,
  value: unknown,
): void {
  if (locked.value) return
  const row = localRows.value[rowIndex]
  if (!row) return
  row.values = { ...row.values, [columnName]: value }
  emitLocalRows()
}

function addRow(): void {
  if (locked.value || columns.value.length === 0) return
  localRows.value.push(createEditableRow(createEmptyJsonListRow(columns.value)))
  emitLocalRows()
}

function removeRow(index: number): void {
  if (locked.value) return
  localRows.value.splice(index, 1)
  emitLocalRows()
}

function onReorderEnd(): void {
  emitLocalRows()
}
</script>

<template>
  <div class="crm-json-list-field flex flex-col gap-2 w-full">
    <small
      v-if="columns.length === 0"
      class="text-muted-color"
    >
      {{
        t(
          'jsonField.noColumns',
          'No columns configured for this JSON List field.',
        )
      }}
    </small>

    <template v-else>
      <div class="crm-json-list-field__table overflow-x-auto">
        <table class="crm-json-list-field__grid w-full">
          <thead>
            <tr>
              <th
                v-if="!locked"
                class="w-10"
              />
              <th
                v-for="col in columns"
                :key="col.name"
                class="text-left text-[0.8rem] text-surface-600 font-medium pb-1 pr-2"
              >
                {{ col.name }}
              </th>
              <th class="w-10" />
            </tr>
          </thead>
          <VueDraggableNext
            :list="localRows"
            tag="tbody"
            handle=".crm-json-list-field__drag"
            :disabled="locked"
            :animation="150"
            ghost-class="opacity-[0.45]"
            @end="onReorderEnd"
          >
            <tr
              v-for="(row, rowIndex) in localRows"
              :key="row.key"
            >
              <td
                v-if="!locked"
                class="pb-2 align-middle w-10"
              >
                <button
                  type="button"
                  class="crm-json-list-field__drag cursor-grab border-0 bg-transparent text-muted-color px-1"
                  :aria-label="t('jsonField.dragRow', 'Drag to reorder')"
                  :title="t('jsonField.dragRow', 'Drag to reorder')"
                >
                  <i
                    class="pi pi-bars"
                    aria-hidden="true"
                  />
                </button>
              </td>
              <td
                v-for="col in columns"
                :key="col.name"
                class="pr-2 pb-2 align-middle"
              >
                <InputNumber
                  v-if="col.type === 'number'"
                  :model-value="
                    typeof row.values[col.name] === 'number'
                      ? (row.values[col.name] as number)
                      : null
                  "
                  fluid
                  :disabled="locked"
                  :input-id="
                    inputId
                      ? `${inputId}_${rowIndex}_${col.name}`
                      : undefined
                  "
                  @update:model-value="updateCell(rowIndex, col.name, $event)"
                />
                <Checkbox
                  v-else-if="col.type === 'boolean'"
                  :model-value="Boolean(row.values[col.name])"
                  binary
                  :disabled="locked"
                  :input-id="
                    inputId
                      ? `${inputId}_${rowIndex}_${col.name}`
                      : undefined
                  "
                  @update:model-value="updateCell(rowIndex, col.name, $event)"
                />
                <InputText
                  v-else
                  :model-value="
                    row.values[col.name] == null ? '' : String(row.values[col.name])
                  "
                  fluid
                  :disabled="locked"
                  :readonly="readonly"
                  autocomplete="off"
                  :id="
                    inputId
                      ? `${inputId}_${rowIndex}_${col.name}`
                      : undefined
                  "
                  @update:model-value="updateCell(rowIndex, col.name, $event)"
                />
              </td>
              <td class="pb-2 align-middle">
                <Button
                  icon="pi pi-trash"
                  text
                  rounded
                  severity="danger"
                  :disabled="locked"
                  :aria-label="t('jsonField.removeRow', 'Remove row')"
                  @click="removeRow(rowIndex)"
                />
              </td>
            </tr>
          </VueDraggableNext>
        </table>
      </div>

      <div>
        <Button
          :label="t('jsonField.addRow', 'Add row')"
          icon="pi pi-plus"
          size="small"
          severity="secondary"
          outlined
          :disabled="locked"
          @click="addRow"
        />
      </div>
    </template>
  </div>
</template>
