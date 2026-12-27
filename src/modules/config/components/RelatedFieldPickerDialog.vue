<script lang="ts">
export default {
  name: 'RelatedFieldPickerDialog',
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import { useTranslation } from '@/core/translation'
import { MAX_NESTED_FIELD_TREE_DEPTH } from '@/core/fieldOptions'
import RelatedFieldTreePanel from './RelatedFieldTreePanel.vue'

const props = withDefaults(
  defineProps<{
    visible: boolean
    collection: string
    modelValue: string
    maxDepth?: number
    writableOnly?: boolean
    excludeFields?: string[]
    reachableRelatedCollection?: string
    header?: string
  }>(),
  {
    maxDepth: MAX_NESTED_FIELD_TREE_DEPTH,
    writableOnly: false,
    excludeFields: () => [],
    reachableRelatedCollection: '',
    header: '',
  },
)

const emit = defineEmits<{
  'update:visible': [visible: boolean]
  select: [path: string]
}>()

const { t } = useTranslation()

const dialogVisible = computed({
  get: () => props.visible,
  set: (visible: boolean) => emit('update:visible', visible),
})

function selectPath(path: string): void {
  emit('select', path)
  dialogVisible.value = false
}

function closeDialog(): void {
  dialogVisible.value = false
}
</script>

<template>
  <Dialog
    v-model:visible="dialogVisible"
    modal
    :header="
      props.header || t('tableSettings.relatedFieldPickerTitle', 'Choose lookup field')
    "
    :style="{ width: 'min(520px, 94vw)' }"
  >
    <RelatedFieldTreePanel
      :active="dialogVisible"
      :collection="collection"
      :model-value="modelValue"
      :max-depth="maxDepth"
      :writable-only="writableOnly"
      :exclude-fields="excludeFields"
      :reachable-related-collection="reachableRelatedCollection"
      @select="selectPath"
    />

    <template #footer>
      <Button
        :label="t('common.cancel', 'Cancel')"
        severity="secondary"
        text
        @click="closeDialog"
      />
    </template>
  </Dialog>
</template>
