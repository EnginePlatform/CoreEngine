import type { FieldDefinition, RelationDefinition } from '@/interfaces'
import {
  disambiguateFieldOptionLabels,
  fieldSelectOptions,
  MAX_NESTED_FIELD_TREE_DEPTH,
} from '@/core/fieldOptions'
import { isRequestOnlySystemFieldName } from '@/core/layoutFieldRules'
import {
  keysEqual,
  relatedCollectionForCollectionField,
} from '@/core/relationHelpers'

/** System fields that stay visible in the lookup picker without the checkbox. */
const ALWAYS_VISIBLE_PICKER_SYSTEM_FIELDS = new Set(['name', 'location_id'])

export interface RelatedFieldTreeDataSource {
  fieldsForCollection: (collection: string) => Promise<FieldDefinition[]>
  relations: () => Promise<RelationDefinition[]>
}

export interface RelatedFieldTreeNode {
  key: string
  label: string
  labelPath: string
  value: string
  field: string
  owningCollection: string
  relatedCollection: string | null
  expandable: boolean
  readonly: boolean
  childrenLoaded: boolean
  children: RelatedFieldTreeNode[]
}

export interface RelatedFieldTreeSessionOptions {
  collection: string
  maxDepth?: number
  /** Hide readonly fields and system fields except Name and Location. */
  writableOnly?: boolean
  /** Field api_names omitted from every tree level. */
  excludeFields?: string[]
  /** Extra per-field gate applied at every tree level. */
  includeField?: (
    field: FieldDefinition,
    collection: string,
    relations: RelationDefinition[],
  ) => boolean
  /**
   * Keep lookup hops that can reach this related collection, and treat
   * lookups to that collection as selectable leaves.
   */
  reachableRelatedCollection?: string
  source?: RelatedFieldTreeDataSource
}

export interface RelatedFieldTreeSession {
  loadRoot: () => Promise<RelatedFieldTreeNode[]>
  expand: (path: string) => Promise<RelatedFieldTreeNode[]>
  ensurePath: (path: string) => Promise<RelatedFieldTreeNode[]>
  expandRemaining: () => Promise<RelatedFieldTreeNode[]>
  nodes: () => RelatedFieldTreeNode[]
  findNode: (path: string) => RelatedFieldTreeNode | null
  labelForPath: (path: string) => string
}

function normalizeFieldName(field: string): string {
  return String(field || '').trim().toLowerCase()
}

function includePickerField(field: FieldDefinition): boolean {
  return Boolean(field.field) && !field.meta?.hidden
}

function isPickerComputeReadonly(field: FieldDefinition): boolean {
  const iface = String(field.meta?.interface ?? '').toLowerCase()
  if (
    iface.includes('formula') ||
    iface.includes('rollup') ||
    iface.includes('autonumber') ||
    iface.includes('calculated') ||
    iface.includes('computed')
  ) {
    return true
  }
  const options = field.meta?.options
  if (options && typeof options === 'object') {
    const mode = String(
      (options as Record<string, unknown>).computeMode ??
        (options as Record<string, unknown>).compute_mode ??
        '',
    )
      .trim()
      .toLowerCase()
    if (mode === 'formula' || mode === 'rollup' || mode === 'autonumber') {
      return true
    }
  }
  return false
}

export function isWritablePickerField(field: FieldDefinition): boolean {
  if (normalizeFieldName(field.field) === 'location_id') return true
  if (field.meta?.readonly === true) return false
  if (field.meta?.writeRestricted === true) return false
  return !isPickerComputeReadonly(field)
}

function includeWritablePickerField(field: FieldDefinition): boolean {
  if (!includePickerField(field)) return false
  if (!isWritablePickerField(field)) return false
  if (isHiddenPickerSystemField(field.field)) return false
  return true
}

export function isAlwaysVisiblePickerSystemField(field: string): boolean {
  return ALWAYS_VISIBLE_PICKER_SYSTEM_FIELDS.has(normalizeFieldName(field))
}

export function isHiddenPickerSystemField(field: string): boolean {
  if (isAlwaysVisiblePickerSystemField(field)) return false
  return isRequestOnlySystemFieldName(field)
}

function relatedCollectionForField(
  field: FieldDefinition,
  owningCollection: string,
  relations: RelationDefinition[],
): string {
  return (
    relatedCollectionForCollectionField(relations, owningCollection, field.field) ||
    String(field.schema?.foreign_key_table ?? '').trim()
  )
}

function cloneNodes(nodes: RelatedFieldTreeNode[]): RelatedFieldTreeNode[] {
  return nodes.map((node) => ({
    ...node,
    children: cloneNodes(node.children),
  }))
}

function findNodeIn(
  nodes: RelatedFieldTreeNode[],
  path: string,
): RelatedFieldTreeNode | null {
  for (const node of nodes) {
    if (node.key === path) return node
    const child = findNodeIn(node.children, path)
    if (child) return child
  }
  return null
}

function ancestorPaths(path: string): string[] {
  const parts = path.split('.').map((part) => part.trim()).filter(Boolean)
  const ancestors: string[] = []
  for (let index = 1; index < parts.length; index += 1) {
    ancestors.push(parts.slice(0, index).join('.'))
  }
  return ancestors
}

export function formatRelatedFieldPathLabel(
  nodes: RelatedFieldTreeNode[],
  path: string,
): string {
  const trimmed = String(path || '').trim()
  if (!trimmed) return ''
  const node = findNodeIn(nodes, trimmed)
  return node?.labelPath || trimmed
}

async function defaultDataSource(): Promise<RelatedFieldTreeDataSource> {
  const schema = await import('@/modules/entities/services/collectionSchema')
  return {
    fieldsForCollection: (collection) => schema.getCachedCollectionFields(collection),
    relations: async () =>
      (await schema.getCachedRelations()) as unknown as RelationDefinition[],
  }
}

export function createRelatedFieldTreeSession(
  options: RelatedFieldTreeSessionOptions,
): RelatedFieldTreeSession {
  const rootCollection = String(options.collection || '').trim()
  const maxDepth = options.maxDepth ?? MAX_NESTED_FIELD_TREE_DEPTH
  const writableOnly = options.writableOnly === true
  const reachableRelatedCollection = String(
    options.reachableRelatedCollection || '',
  ).trim()
  const excludedFields = new Set(
    (options.excludeFields ?? []).map((field) => normalizeFieldName(field)),
  )
  const reachCache = new Map<string, boolean>()
  let sourcePromise: Promise<RelatedFieldTreeDataSource> | null = options.source
    ? Promise.resolve(options.source)
    : null
  const fieldsCache = new Map<string, FieldDefinition[]>()
  let relationsCache: RelationDefinition[] | null = null
  let rootNodes: RelatedFieldTreeNode[] = []

  async function source(): Promise<RelatedFieldTreeDataSource> {
    if (!sourcePromise) sourcePromise = defaultDataSource()
    return sourcePromise
  }

  async function loadRelations(): Promise<RelationDefinition[]> {
    if (relationsCache) return relationsCache
    relationsCache = await (await source()).relations()
    return relationsCache
  }

  async function loadFields(collection: string): Promise<FieldDefinition[]> {
    const key = collection.trim().toLowerCase()
    const cached = fieldsCache.get(key)
    if (cached) return cached
    const fields = await (await source()).fieldsForCollection(collection)
    fieldsCache.set(key, fields)
    return fields
  }

  async function buildLevel(input: {
    collection: string
    parentPath: string
    parentLabelPath: string
    depth: number
    ancestorCollections: string[]
  }): Promise<RelatedFieldTreeNode[]> {
    const [fields, relations] = await Promise.all([
      loadFields(input.collection),
      loadRelations(),
    ])
    const selectable = fields.filter((field) => {
      if (excludedFields.has(normalizeFieldName(field.field))) return false
      if (
        options.includeField &&
        !options.includeField(field, input.collection, relations)
      ) {
        return false
      }
      return writableOnly
        ? includeWritablePickerField(field)
        : includePickerField(field)
    })

    async function collectionCanReachTarget(
      collection: string,
      depth: number,
      ancestorCollections: string[],
    ): Promise<boolean> {
      if (!reachableRelatedCollection || !collection.trim()) return false
      const cacheKey = `${collection.trim().toLowerCase()}|${depth}`
      const cached = reachCache.get(cacheKey)
      if (cached !== undefined) return cached

      const [levelFields, relations] = await Promise.all([
        loadFields(collection),
        loadRelations(),
      ])
      let reached = false
      for (const field of levelFields) {
        if (excludedFields.has(normalizeFieldName(field.field))) continue
        if (
          options.includeField &&
          !options.includeField(field, collection, relations)
        ) {
          continue
        }
        const allowed = writableOnly
          ? includeWritablePickerField(field)
          : includePickerField(field)
        if (!allowed) continue
        const relatedCollection = relatedCollectionForField(
          field,
          collection,
          relations,
        )
        if (keysEqual(relatedCollection, reachableRelatedCollection)) {
          reached = true
          break
        }
        const alreadyVisited = ancestorCollections.some((name) =>
          keysEqual(name, relatedCollection),
        )
        if (
          relatedCollection &&
          depth < maxDepth &&
          !alreadyVisited &&
          (await collectionCanReachTarget(relatedCollection, depth + 1, [
            ...ancestorCollections,
            relatedCollection,
          ]))
        ) {
          reached = true
          break
        }
      }
      reachCache.set(cacheKey, reached)
      return reached
    }
    const optionsByField = new Map(
      disambiguateFieldOptionLabels(fieldSelectOptions(selectable)).map(
        (option) => [option.value, option] as const,
      ),
    )

    const nodes: RelatedFieldTreeNode[] = []
    for (const field of selectable) {
      const option = optionsByField.get(field.field)
      if (!option) continue
      const path = input.parentPath ? `${input.parentPath}.${option.value}` : option.value
      const labelPath = input.parentLabelPath
        ? `${input.parentLabelPath} / ${option.label}`
        : option.label
      const relatedCollection = relatedCollectionForField(
        field,
        input.collection,
        relations,
      )
      if (reachableRelatedCollection) {
        const isTarget = keysEqual(relatedCollection, reachableRelatedCollection)
        if (!isTarget) {
          if (!relatedCollection || input.depth >= maxDepth) continue
          const canReach = await collectionCanReachTarget(
            relatedCollection,
            input.depth + 1,
            [...input.ancestorCollections, relatedCollection],
          )
          if (!canReach) continue
        }
      }
      const alreadyVisited = input.ancestorCollections.some((name) =>
        keysEqual(name, relatedCollection),
      )
      const expandable =
        Boolean(relatedCollection) &&
        input.depth < maxDepth &&
        !alreadyVisited &&
        !(
          reachableRelatedCollection &&
          keysEqual(relatedCollection, reachableRelatedCollection)
        )

      nodes.push({
        key: path,
        label: option.label,
        labelPath,
        value: path,
        field: option.value,
        owningCollection: input.collection,
        relatedCollection: relatedCollection || null,
        expandable,
        readonly: !isWritablePickerField(field),
        childrenLoaded: !expandable,
        children: [],
      })
    }

    nodes.sort((left, right) => {
      if (left.expandable !== right.expandable) return left.expandable ? 1 : -1
      return left.label.localeCompare(right.label)
    })
    return nodes
  }

  async function loadRoot(): Promise<RelatedFieldTreeNode[]> {
    if (!rootCollection) {
      rootNodes = []
      return []
    }
    rootNodes = await buildLevel({
      collection: rootCollection,
      parentPath: '',
      parentLabelPath: '',
      depth: 0,
      ancestorCollections: [rootCollection],
    })
    return cloneNodes(rootNodes)
  }

  async function expand(path: string): Promise<RelatedFieldTreeNode[]> {
    const trimmed = String(path || '').trim()
    if (!trimmed) return cloneNodes(rootNodes)
    if (!rootNodes.length) await loadRoot()

    const node = findNodeIn(rootNodes, trimmed)
    if (!node || !node.expandable || !node.relatedCollection) {
      return cloneNodes(rootNodes)
    }
    if (node.childrenLoaded) return cloneNodes(rootNodes)

    const depth = trimmed.split('.').filter(Boolean).length
    const ancestorCollections = [rootCollection]
    let walkPath = ''
    for (const segment of trimmed.split('.').filter(Boolean)) {
      walkPath = walkPath ? `${walkPath}.${segment}` : segment
      const ancestor = findNodeIn(rootNodes, walkPath)
      if (ancestor?.relatedCollection) {
        ancestorCollections.push(ancestor.relatedCollection)
      }
    }

    node.children = await buildLevel({
      collection: node.relatedCollection,
      parentPath: node.key,
      parentLabelPath: node.labelPath,
      depth,
      ancestorCollections,
    })
    node.childrenLoaded = true
    return cloneNodes(rootNodes)
  }

  async function ensurePath(path: string): Promise<RelatedFieldTreeNode[]> {
    if (!rootNodes.length) await loadRoot()
    for (const ancestor of ancestorPaths(path)) {
      await expand(ancestor)
    }
    return cloneNodes(rootNodes)
  }

  async function expandRemaining(): Promise<RelatedFieldTreeNode[]> {
    if (!rootNodes.length) await loadRoot()

    async function walk(list: RelatedFieldTreeNode[]): Promise<void> {
      for (const node of list) {
        if (node.expandable && !node.childrenLoaded) {
          await expand(node.key)
        }
        const current = findNodeIn(rootNodes, node.key)
        if (current?.childrenLoaded) await walk(current.children)
      }
    }

    await walk(rootNodes)
    return cloneNodes(rootNodes)
  }

  return {
    loadRoot,
    expand,
    ensurePath,
    expandRemaining,
    nodes: () => cloneNodes(rootNodes),
    findNode: (path: string) => findNodeIn(rootNodes, String(path || '').trim()),
    labelForPath: (path: string) => formatRelatedFieldPathLabel(rootNodes, path),
  }
}

/** Hide selected paths. Keep expandable lookups so related fields stay reachable. */
export function pruneSelectedRelatedFieldTreeNodes(
  nodes: RelatedFieldTreeNode[],
  selectedPaths: ReadonlySet<string>,
): RelatedFieldTreeNode[] {
  return nodes.flatMap((node) => {
    const childNodes = node.childrenLoaded
      ? pruneSelectedRelatedFieldTreeNodes(node.children, selectedPaths)
      : []

    if (selectedPaths.has(node.key)) {
      if (node.expandable) {
        return [
          {
            ...node,
            children: node.childrenLoaded ? childNodes : node.children,
          },
        ]
      }
      return childNodes.length > 0 ? [{ ...node, children: childNodes }] : []
    }

    return [
      {
        ...node,
        children: node.childrenLoaded ? childNodes : node.children,
      },
    ]
  })
}

export function filterRelatedFieldPickerNodes(
  nodes: RelatedFieldTreeNode[],
  options: {
    showSystemFields: boolean
    searchQuery?: string
    keepPath?: string
    writableOnly?: boolean
  },
): RelatedFieldTreeNode[] {
  if (options.showSystemFields && !options.writableOnly) return nodes

  const query = String(options.searchQuery ?? '').trim().toLowerCase()
  const keepPath = String(options.keepPath ?? '').trim()
  const writableOnly = options.writableOnly === true

  return nodes.flatMap((node) => {
    const matchesSearch =
      Boolean(query) &&
      (node.label.toLowerCase().includes(query) ||
        node.key.toLowerCase().includes(query) ||
        node.field.toLowerCase().includes(query))
    const onKeepPath =
      Boolean(keepPath) &&
      (keepPath === node.key || keepPath.startsWith(`${node.key}.`))
    const hiddenSystem = isHiddenPickerSystemField(node.field)
    const hiddenReadonly = writableOnly && node.readonly
    const filteredChildren = node.childrenLoaded
      ? filterRelatedFieldPickerNodes(node.children, options)
      : []

    if (
      hiddenReadonly &&
      !onKeepPath &&
      filteredChildren.length === 0
    ) {
      return []
    }

    if (
      hiddenSystem &&
      (writableOnly ? !onKeepPath : !matchesSearch && !onKeepPath) &&
      filteredChildren.length === 0
    ) {
      return []
    }

    return [
      {
        ...node,
        children: node.childrenLoaded ? filteredChildren : node.children,
      },
    ]
  })
}

export function filterRelatedFieldTreeNodes(
  nodes: RelatedFieldTreeNode[],
  query: string,
): RelatedFieldTreeNode[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return nodes

  return nodes.flatMap((node) => {
    const label = node.label.toLowerCase()
    const key = node.key.toLowerCase()
    const filteredChildren = node.childrenLoaded
      ? filterRelatedFieldTreeNodes(node.children, query)
      : []
    if (
      label.includes(normalized) ||
      key.includes(normalized) ||
      filteredChildren.length > 0
    ) {
      return [
        {
          ...node,
          children: filteredChildren.length > 0 ? filteredChildren : node.children,
        },
      ]
    }
    return []
  })
}
