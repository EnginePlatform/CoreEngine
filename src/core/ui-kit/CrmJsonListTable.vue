<script lang="ts">
export default {
  name: 'CrmJsonListTable',
  inheritAttrs: false,
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import {
  normalizeJsonListValue,
  resolveJsonListColumns,
  type JsonListColumn,
} from '@/core/jsonField'

const props = withDefaults(
  defineProps<{
    modelValue?: unknown
    columns?: JsonListColumn[]
  }>(),
  {
    modelValue: undefined,
    columns: () => [],
  },
)

const resolvedColumns = computed(() =>
  resolveJsonListColumns(props.modelValue, props.columns),
)

const rows = computed(() =>
  normalizeJsonListValue(props.modelValue, resolvedColumns.value),
)

function formatCell(value: unknown): string {
  if (value === null || value === undefined || value === '') return '-'
  return String(value)
}
</script>

<template>
  <div class="crm-json-list-table w-full overflow-x-auto">
    <DataTable
      v-if="resolvedColumns.length > 0 && rows.length > 0"
      :value="rows"
      size="small"
      striped-rows
      class="w-full text-sm"
    >
      <Column
        v-for="col in resolvedColumns"
        :key="col.name"
        :field="col.name"
        :header="col.name"
      >
        <template #body="{ data }">
          <Checkbox
            v-if="col.type === 'boolean'"
            :model-value="Boolean(data[col.name])"
            binary
            class="pointer-events-none"
            :tabindex="-1"
          />
          <span v-else>{{ formatCell(data[col.name]) }}</span>
        </template>
      </Column>
    </DataTable>
    <span v-else class="text-muted-color text-sm">-</span>
  </div>
</template>
