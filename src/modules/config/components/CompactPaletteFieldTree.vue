<script lang="ts">
export default {
  name: 'CompactPaletteFieldTree',
}
</script>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { VueDraggableNext } from 'vue-draggable-next'
import type { PaletteItem } from '@/modules/entities/utils/fieldPalette'
import { DIALOG_SORTABLE_ATTRS } from '../utils/dialogSortable'
import { useTranslation } from '@/core/translation'

export type CompactPaletteTreeNode = {
  key: string
  item: PaletteItem
  /** Short label for the tree row (last path segment). */
  shortLabel: string
  assigned: boolean
  children: CompactPaletteTreeNode[]
}

const props = defineProps<{
  nodes: CompactPaletteTreeNode[]
  expandedKeys: Record<string, boolean>
  paletteIcon: (item: Pick<PaletteItem, 'component' | 'multiple' | 'allowedMimeTypes'>) => string
  clonePaletteItem: (item: PaletteItem) => unknown
}>()

const emit = defineEmits<{
  toggle: [key: string]
}>()

const { t } = useTranslation()

/** Mutable single-item lists for drag clones. */
const dragLists = ref<Record<string, PaletteItem[]>>({})

watch(
  () => props.nodes,
  (nodes) => {
    const next: Record<string, PaletteItem[]> = {}
    const walk = (list: CompactPaletteTreeNode[]) => {
      for (const node of list) {
        if (!node.assigned) {
          next[node.key] = [node.item]
        }
        if (node.children.length) walk(node.children)
      }
    }
    walk(nodes)
    dragLists.value = next
  },
  { immediate: true, deep: true },
)

function hasChildren(node: CompactPaletteTreeNode): boolean {
  return node.children.length > 0
}

function isExpanded(key: string): boolean {
  return Boolean(props.expandedKeys[key])
}

function rowLabel(node: CompactPaletteTreeNode): string {
  return node.shortLabel || node.item.label
}
</script>

<template>
  <div class="compact-palette-tree flex flex-col gap-1.5 min-h-0">
    <div
      v-for="node in nodes"
      :key="node.key"
      class="compact-palette-tree__node flex flex-col gap-1"
    >
      <div class="compact-palette-tree__row flex items-stretch gap-0.5 min-w-0">
        <button
          v-if="hasChildren(node)"
          type="button"
          class="compact-palette-tree__toggle shrink-0"
          :aria-expanded="isExpanded(node.key)"
          :aria-label="t('formBuilder.expandField', 'Expand nested fields')"
          @click="emit('toggle', node.key)"
        >
          <i
            class="pi text-[0.75rem]"
            :class="isExpanded(node.key) ? 'pi-chevron-down' : 'pi-chevron-right'"
            aria-hidden="true"
          />
        </button>
        <span
          v-else
          class="compact-palette-tree__toggle compact-palette-tree__toggle--spacer shrink-0"
          aria-hidden="true"
        />

        <div
          v-if="node.assigned"
          class="palette-card palette-card--assigned flex-1 min-w-0"
          :title="node.item.fieldKey"
        >
          <span class="palette-card__drag palette-card__drag--muted" aria-hidden="true">⠿</span>
          <i class="palette-card__icon pi" :class="paletteIcon(node.item)" aria-hidden="true" />
          <span class="flex-1 min-w-0 truncate text-[0.84rem] leading-tight">
            {{ rowLabel(node) }}
          </span>
        </div>
        <VueDraggableNext
          v-else-if="(dragLists[node.key] ?? []).length > 0"
          :list="dragLists[node.key]"
          :group="{ name: 'layout-fields', pull: 'clone', put: false }"
          :sort="false"
          :clone="clonePaletteItem"
          v-bind="DIALOG_SORTABLE_ATTRS"
          item-key="id"
          tag="div"
          class="flex-1 min-w-0"
        >
          <div
            v-for="element in dragLists[node.key]"
            :key="element.id"
            class="palette-card"
            :title="element.fieldKey"
          >
            <span class="palette-card__drag" aria-hidden="true">⠿</span>
            <i class="palette-card__icon pi" :class="paletteIcon(element)" aria-hidden="true" />
            <span class="flex-1 min-w-0 truncate text-[0.84rem] text-ink leading-tight">
              {{ rowLabel(node) }}
            </span>
          </div>
        </VueDraggableNext>
      </div>

      <CompactPaletteFieldTree
        v-if="hasChildren(node) && isExpanded(node.key)"
        class="compact-palette-tree__children"
        :nodes="node.children"
        :expanded-keys="expandedKeys"
        :palette-icon="paletteIcon"
        :clone-palette-item="clonePaletteItem"
        @toggle="emit('toggle', $event)"
      />
    </div>
  </div>
</template>

<style scoped>
.compact-palette-tree {
  --tree-ink: var(--notion-ink, #37352f);
  --tree-ink-muted: var(--notion-ink-muted, rgba(55, 53, 47, 0.45));
  --tree-card: var(--notion-card, #fff);
  --tree-line: var(--notion-line, rgba(55, 53, 47, 0.12));
  --tree-hover: var(--notion-hover, rgba(55, 53, 47, 0.08));
}

.compact-palette-tree__toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.35rem;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--tree-ink-muted);
  cursor: pointer;
}

.compact-palette-tree__toggle:hover {
  background: var(--tree-hover);
  color: var(--tree-ink);
}

.compact-palette-tree__toggle--spacer {
  visibility: hidden;
  pointer-events: none;
}

.compact-palette-tree__children {
  padding-left: 1.35rem;
}

.palette-card {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  width: 100%;
  padding: 0.48rem 0.55rem;
  background: var(--tree-card);
  border: 1px solid var(--tree-line);
  border-radius: 8px;
  cursor: grab;
  user-select: none;
  color: var(--tree-ink);
}

.palette-card:active {
  cursor: grabbing;
}

.palette-card:hover,
.palette-card--assigned:hover {
  background: var(--tree-hover);
}

.palette-card__icon {
  flex-shrink: 0;
  width: 1rem;
  font-size: 0.75rem;
  line-height: 1;
  color: var(--tree-ink-muted);
}

.palette-card__drag {
  flex-shrink: 0;
  color: var(--tree-ink-muted);
  font-size: 0.85rem;
  letter-spacing: -0.15em;
  line-height: 1;
}

.palette-card__drag--muted {
  opacity: 0.45;
}

.palette-card--assigned {
  cursor: default;
  background: var(--tree-hover);
  border-color: transparent;
  color: var(--tree-ink-muted);
}
</style>
