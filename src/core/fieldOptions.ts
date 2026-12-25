import type { FieldDefinition } from '@/interfaces'
import type { TreeNode } from 'openvue/treenode'
import { isRequestOnlySystemFieldName } from '@/core/layoutFieldRules'
import { humanizeFieldName } from '@/modules/entities/utils/recordDisplay'

export interface FieldOption {
  label: string
  value: string
}

export type FieldTreeNode = TreeNode & {
  data: FieldOption
  children?: FieldTreeNode[]
}

/** M2O hops from the root collection (contact → account → price_group = 2). */
export const MAX_NESTED_FIELD_TREE_DEPTH = 2

/** Relation aliases stay hidden; live rollup / M2M ALIAS fields are selectable. */
function isSelectableField(field: FieldDefinition): boolean {
  if (field.type !== 'alias') return true
  const options = field.meta?.options
  if (options && typeof options === 'object') {
    const record = options as Record<string, unknown>
    const mode = String(record.computeMode ?? record.compute_mode ?? '')
      .trim()
      .toLowerCase()
    if (mode === 'rollup' || (record.rollup && typeof record.rollup === 'object')) {
      return true
    }
  }
  const iface = String(field.meta?.interface ?? '').toLowerCase()
  return (
    iface.includes('list-m2m') ||
    iface.includes('calculated') ||
    iface.includes('formula') ||
    iface.includes('computed') ||
    iface.includes('currency')
  )
}

export function fieldSelectOptions(fields: FieldDefinition[]): FieldOption[] {
  return fields
    .filter(isSelectableField)
    .map((field) => ({
      label: field.meta?.note?.trim() || humanizeFieldName(field.field),
      value: field.field,
    }))
}

/**
 * When two options share the same display label (e.g. item_group.parent and
 * item_group.parent_group both labeled "Parent group"), append the field api
 * name so the picker stays unambiguous.
 */
export function disambiguateFieldOptionLabels(options: FieldOption[]): FieldOption[] {
  const counts = new Map<string, number>()
  for (const option of options) {
    const key = option.label.trim().toLowerCase()
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return options.map((option) => {
    const key = option.label.trim().toLowerCase()
    if ((counts.get(key) ?? 0) < 2) return option
    if (option.label.includes(`(${option.value})`)) return option
    return {
      ...option,
      label: `${option.label} (${option.value})`,
    }
  })
}

/** Flatten an expandable field tree into Select options (paths as values). */
export function flattenFieldTreeOptions(nodes: FieldTreeNode[]): FieldOption[] {
  const out: FieldOption[] = []
  const walk = (list: FieldTreeNode[]): void => {
    for (const node of list) {
      const value = String(node.data?.value ?? '').trim()
      if (value) {
        out.push({
          label: String(node.data?.label ?? value).trim() || value,
          value,
        })
      }
      if (node.children?.length) walk(node.children)
    }
  }
  walk(nodes)
  return disambiguateFieldOptionLabels(out)
}

export function nestedFieldOptions(
  fields: FieldDefinition[],
  nestedFieldsByCollection: Record<string, FieldDefinition[]>,
  relatedCollectionForField: (field: FieldDefinition) => string,
): FieldOption[] {
  return fields
    .filter(isSelectableField)
    .flatMap((field) => {
      const [base] = fieldSelectOptions([field])
      if (!base) return []

      const relatedCollection = relatedCollectionForField(field)
      if (!relatedCollection) return [base]

      return [
        base,
        ...fieldSelectOptions(nestedFieldsByCollection[relatedCollection] ?? []).map((nestedField) => ({
          label: `${base.label} / ${nestedField.label}`,
          value: `${field.field}.${nestedField.value}`,
        })),
      ]
    })
}

export type RelatedCollectionResolver = (
  field: FieldDefinition,
  owningCollection: string,
) => string

export interface BuildFieldTreeOptions {
  /** Collection that owns `fields` (root of this tree level). */
  owningCollection: string
  parentPath?: string
  parentLabel?: string
  /** Current M2O hop depth (0 = root entity fields). */
  depth?: number
  /** Max M2O hops to expand (default {@link MAX_NESTED_FIELD_TREE_DEPTH}). */
  maxDepth?: number
}

/**
 * Build an expandable field tree. M2O fields nest their related entity fields
 * up to `maxDepth` hops so paths like `account.price_group.name` are selectable.
 */
export function buildFieldTreeNodes(
  fields: FieldDefinition[],
  nestedFieldsByCollection: Record<string, FieldDefinition[]>,
  relatedCollectionForField: RelatedCollectionResolver,
  options: BuildFieldTreeOptions,
): FieldTreeNode[] {
  const owningCollection = options.owningCollection
  const parentPath = options.parentPath ?? ''
  const parentLabel = options.parentLabel ?? ''
  const depth = options.depth ?? 0
  const maxDepth = options.maxDepth ?? MAX_NESTED_FIELD_TREE_DEPTH

  return fields
    .filter(isSelectableField)
    .map((field) => {
      const [base] = fieldSelectOptions([field])
      if (!base) return null

      const path = parentPath ? `${parentPath}.${base.value}` : base.value
      const labelPath = parentLabel ? `${parentLabel} / ${base.label}` : base.label
      const relatedCollection = relatedCollectionForField(field, owningCollection)
      const canDescend = Boolean(relatedCollection) && depth < maxDepth

      let children: FieldTreeNode[] | undefined
      if (canDescend && relatedCollection) {
        const childFields = nestedFieldsByCollection[relatedCollection] ?? []
        children = buildFieldTreeNodes(
          childFields,
          nestedFieldsByCollection,
          relatedCollectionForField,
          {
            owningCollection: relatedCollection,
            parentPath: path,
            parentLabel: labelPath,
            depth: depth + 1,
            maxDepth,
          },
        )
      }

      const node: FieldTreeNode = {
        key: path,
        label: base.label,
        data: {
          label: labelPath,
          value: path,
        },
        leaf: !children?.length,
        ...(children?.length ? { children } : {}),
      }

      return node
    })
    .filter((node): node is FieldTreeNode => Boolean(node))
}

export function pruneSelectedFieldTreeNodes(
  nodes: FieldTreeNode[],
  selectedPaths: ReadonlySet<string>,
): FieldTreeNode[] {
  return nodes.flatMap((node) => {
    const childNodes = node.children
      ? pruneSelectedFieldTreeNodes(node.children, selectedPaths)
      : []

    if (selectedPaths.has(String(node.key))) {
      return childNodes.length > 0 ? [{ ...node, children: childNodes, leaf: false }] : []
    }

    return [{
      ...node,
      children: childNodes.length > 0 ? childNodes : node.children,
      leaf: childNodes.length === 0 && !node.children?.length,
    }]
  })
}

export function filterFieldTreeNodes(
  nodes: FieldTreeNode[],
  query: string,
): FieldTreeNode[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return nodes

  return nodes.flatMap((node) => {
    const label = String(node.label ?? '').toLowerCase()
    const key = String(node.key ?? '').toLowerCase()
    const filteredChildren = node.children
      ? filterFieldTreeNodes(node.children, query)
      : []

    if (
      label.includes(normalized) ||
      key.includes(normalized) ||
      filteredChildren.length > 0
    ) {
      return [{
        ...node,
        children: filteredChildren.length > 0 ? filteredChildren : node.children,
      }]
    }

    return []
  })
}

function treeNodeLeafFieldName(node: FieldTreeNode): string {
  const path = String(node.data?.value ?? node.key ?? '')
  const parts = path.split('.').filter(Boolean)
  return parts[parts.length - 1] ?? path
}

/**
 * Hide platform system fields (except Name) unless `showSystemFields` is on.
 * Matching Quick Find still surfaces a hidden system field (same as Setup Fields).
 */
export function filterRequestOnlySystemFieldTreeNodes(
  nodes: FieldTreeNode[],
  options: { showSystemFields: boolean; searchQuery?: string },
): FieldTreeNode[] {
  if (options.showSystemFields) return nodes

  const query = String(options.searchQuery ?? '').trim().toLowerCase()

  return nodes.flatMap((node): FieldTreeNode[] => {
    const label = String(node.label ?? '').toLowerCase()
    const key = String(node.key ?? '').toLowerCase()
    const matchesSearch =
      Boolean(query) && (label.includes(query) || key.includes(query))
    const isRequestOnly = isRequestOnlySystemFieldName(treeNodeLeafFieldName(node))

    // Hide the whole system-field branch unless toggled on or Quick Find matches.
    if (isRequestOnly && !matchesSearch) {
      return []
    }

    const filteredChildren = node.children
      ? filterRequestOnlySystemFieldTreeNodes(node.children, options)
      : []

    if (filteredChildren.length > 0) {
      return [{ ...node, children: filteredChildren, leaf: false }]
    }

    return [
      {
        key: node.key,
        label: node.label,
        data: node.data,
        leaf: true,
      },
    ]
  })
}


export function collectExpandedTreeKeys(
  nodes: FieldTreeNode[],
): Record<string, boolean> {
  return nodes.reduce<Record<string, boolean>>((expanded, node) => {
    expanded[String(node.key)] = true
    if (node.children?.length) {
      Object.assign(expanded, collectExpandedTreeKeys(node.children))
    }
    return expanded
  }, {})
}
