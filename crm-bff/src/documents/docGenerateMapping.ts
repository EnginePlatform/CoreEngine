/**
 * Server-side DocEngine mapping payload: nested reverse-M2O children,
 * M2O display labels, relatedInclude filtering, and applyFieldMapping.
 */
import {
  applyFieldMapping,
  isFieldMappingSpec,
  normalizeFieldMappingSpec,
  parseMappingResultToRules,
} from '@docengine/engine'
import {
  findManyRecords,
  findOneRecord,
} from '../adapters/records/facade.js'
import {
  loadM2ORelations,
  loadReverseM2OChildren,
} from '../adapters/records/relations.js'
import type { RecordAccess } from '../adapters/records/types.js'
import { loadEntityMeta } from '../schema/entityMeta.js'
import { sortPayloadByRelatedListOrder } from './docRelatedListOrder.js'

export const DOC_MAPPING_CHILD_LEVELS = 2
const M2O_EXPAND_DEPTH = 3
const CHILD_LIST_LIMIT = 500

export type RelatedIncludeMap = Record<string, string[]>

export interface MappedGenerateDocument {
  values: Record<string, unknown>
  fieldsExport: Record<string, unknown>
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function fkId(value: unknown): string | null {
  if (value == null || value === '') return null
  if (typeof value === 'object' && !Array.isArray(value) && 'id' in value) {
    const id = (value as { id?: unknown }).id
    if (id == null || id === '') return null
    return String(id)
  }
  return String(value)
}

function relationKey(childCollection: string, fkField: string): string {
  return `${childCollection}_${fkField}`
}

function isFilesJunction(collection: string): boolean {
  const name = collection.trim().toLowerCase()
  return name === 'files' || name.endsWith('_files')
}

export function parseRelatedInclude(raw: unknown): RelatedIncludeMap | null {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  const record = asRecord(value)
  if (!record) return null
  const out: RelatedIncludeMap = {}
  for (const [collection, ids] of Object.entries(record)) {
    const key = collection.trim()
    if (!key) continue
    const list = Array.isArray(ids)
      ? ids
      : typeof ids === 'string'
        ? ids.split(',').map((part) => part.trim())
        : []
    if (!list.length && !Array.isArray(ids) && typeof ids !== 'string') continue
    const cleaned = [
      ...new Set(list.map((id) => String(id ?? '').trim()).filter(Boolean)),
    ]
    out[key] = cleaned
  }
  return Object.keys(out).length ? out : null
}

export function hasTemplateFieldMapping(mapping: unknown): boolean {
  const record = asRecord(mapping)
  if (!record) return false
  if (Array.isArray(record.rules) && record.rules.length > 0) return true
  if (Array.isArray(record.mappings) && record.mappings.length > 0) return true
  if (Array.isArray(record.fields) && record.fields.length > 0) return true
  if (record.kind === 'field' && asRecord(record.sections)) return true
  return Object.keys(record).length > 0
}

export function mappingPathAlternatives(path: string): string[] {
  return path
    .split('||')
    .map((part) =>
      part
        .trim()
        .replace(/^\$payload\.?/, '')
        .replace(/^\$/, '')
        .split('#')[0]!
        .split('|')[0]!
        .trim(),
    )
    .filter((part) => Boolean(part) && !part.startsWith('$'))
}

function firstResolvedFallbackPath(
  path: string,
  snapshot: Record<string, unknown>,
): string {
  const alternatives = mappingPathAlternatives(path)
  if (alternatives.length <= 1) return path
  const formatIndex = path.search(/[#|]/)
  const format = formatIndex >= 0 && !path.includes('||')
    ? path.slice(formatIndex)
    : path.includes('#')
      ? path.slice(path.indexOf('#'))
      : ''
  for (const alternative of alternatives) {
    const value = getPathValue(snapshot, alternative)
    if (value != null && value !== '') return `${alternative}${format}`
  }
  return `${alternatives[alternatives.length - 1]}${format}`
}

function resolveMappingFallbackPaths(
  value: unknown,
  snapshot: Record<string, unknown>,
): unknown {
  if (typeof value === 'string') {
    return value.includes('||') ? firstResolvedFallbackPath(value, snapshot) : value
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveMappingFallbackPaths(item, snapshot))
  }
  const record = asRecord(value)
  if (!record) return value
  const out: Record<string, unknown> = {}
  for (const [key, nested] of Object.entries(record)) {
    out[key] = resolveMappingFallbackPaths(nested, snapshot)
  }
  return out
}

function collectPathStrings(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    for (const path of mappingPathAlternatives(value)) out.add(path)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectPathStrings(item, out)
    return
  }
  const record = asRecord(value)
  if (!record) return
  for (const [key, nested] of Object.entries(record)) {
    if (key === '_groupBy') continue
    if (
      key === 'sourcePath' ||
      key === 'sourceArrayPath' ||
      key === 'path' ||
      key === 'source'
    ) {
      collectPathStrings(nested, out)
      continue
    }
    collectPathStrings(nested, out)
  }
}

function collectTableItemPaths(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectTableItemPaths(item, out)
    return
  }
  const record = asRecord(value)
  if (!record) return
  const source = typeof record._source === 'string' ? record._source.trim() : ''
  const items = asRecord(record.items)
  if (source && items && !isSyntheticGroupPath(source)) {
    for (const nested of Object.values(items)) {
      if (typeof nested !== 'string') continue
      const field = mappingPathAlternatives(nested)[0]
      if (field) out.add(`${source}.${field}`)
    }
  }
  for (const nested of Object.values(record)) collectTableItemPaths(nested, out)
}

function isSyntheticGroupPath(path: string): boolean {
  const trimmed = path.trim().replace(/^\$payload\.?/, '').replace(/^\$/, '')
  return (
    trimmed === '__group' ||
    trimmed === '__rows' ||
    trimmed.startsWith('__rows.') ||
    trimmed === '_groupBy'
  )
}

function qualifyGroupByPath(groupBy: string, sectionSource: string): string {
  const source = sectionSource.trim().replace(/^\$payload\.?/, '')
  const raw = groupBy.trim().replace(/^\$payload\.?/, '')
  if (!source || !raw || isSyntheticGroupPath(raw)) return ''
  const relative = raw.replace(/^\$/, '')
  if (relative === source || relative.startsWith(`${source}.`)) return relative
  return `${source}.${relative}`
}

function collectGroupedRowsTablePaths(mapping: unknown, out: Set<string>): void {
  const sections = asRecord(asRecord(mapping)?.sections)
  if (!sections) return
  for (const section of Object.values(sections)) {
    const record = asRecord(section)
    if (!record) continue
    const source = String(record._source ?? record.source ?? '').trim()
    if (!source) continue
    for (const value of Object.values(record)) {
      const table = asRecord(value)
      const tableSource = String(table?._source ?? table?.source ?? '').trim()
      const items = asRecord(table?.items)
      if (!items || !isSyntheticGroupPath(tableSource)) continue
      for (const nested of Object.values(items)) {
        if (typeof nested !== 'string') continue
        const field = mappingPathAlternatives(nested)[0]
        if (field) out.add(`${source.replace(/^\$payload\.?/, '')}.${field}`)
      }
    }
  }
}

function collectSectionGroupByPaths(
  mapping: unknown,
  templateBody: unknown,
  out: Set<string>,
): void {
  const mappingRecord = asRecord(mapping)
  const sections = asRecord(mappingRecord?.sections)
  if (sections) {
    for (const section of Object.values(sections)) {
      const record = asRecord(section)
      if (!record) continue
      const source = String(record._source ?? record.source ?? '').trim()
      const groupBy = String(record._groupBy ?? '').trim()
      const qualified = qualifyGroupByPath(groupBy, source)
      if (qualified) out.add(qualified)
    }
  }

  const body = asRecord(templateBody)
  const blocks = Array.isArray(body?.blocks) ? body.blocks : []
  for (const block of blocks) {
    const row = asRecord(block)
    if (String(row?.type ?? '') !== 'documentSection') continue
    const data = asRecord(row?.data)
    const sectionName = String(data?.name ?? data?.label ?? '').trim()
    const groupBy = String(data?.groupBy ?? '').trim()
    if (!sectionName || !groupBy || !sections) continue
    const section = asRecord(sections[sectionName])
    const source = String(section?._source ?? section?.source ?? '').trim()
    const qualified = qualifyGroupByPath(groupBy, source)
    if (qualified) out.add(qualified)
  }
}

function walkTemplateSegments(
  segments: unknown,
  visit: (segment: Record<string, unknown>) => void,
): void {
  if (!Array.isArray(segments)) return
  for (const segment of segments) {
    const record = asRecord(segment)
    if (!record) continue
    visit(record)
    walkTemplateSegments(record.segments, visit)
    if (!Array.isArray(record.columns)) continue
    for (const column of record.columns) {
      walkTemplateSegments(asRecord(column)?.segments, visit)
    }
  }
}

function tableSortSource(tableSource: string, sectionSource: string): string {
  const trimmed = tableSource.trim()
  if (!trimmed || isSyntheticGroupPath(trimmed)) return sectionSource
  return trimmed
}

function collectTableSortByPaths(
  mapping: unknown,
  templateBody: unknown,
  out: Set<string>,
): void {
  const mappingRecord = asRecord(mapping)
  const sections = asRecord(mappingRecord?.sections)
  const body = asRecord(templateBody)
  const fieldSchemas = asRecord(body?.fieldSchemas) ?? {}
  const blocks = Array.isArray(body?.blocks) ? body.blocks : []

  for (const block of blocks) {
    const row = asRecord(block)
    if (String(row?.type ?? '') !== 'documentSection') continue
    const data = asRecord(row?.data)
    const sectionName = String(data?.name ?? data?.label ?? '').trim()
    if (!sectionName) continue
    const section = asRecord(sections?.[sectionName])
    const sectionSource = String(section?._source ?? section?.source ?? '').trim()

    walkTemplateSegments(data?.segments, (segment) => {
      if (String(segment.type ?? '') !== 'table') return
      const fieldId = String(segment.id ?? '').trim()
      const schema = asRecord(fieldSchemas[fieldId])
      const sortBy = String(schema?.sortBy ?? '').trim()
      if (!sortBy) return
      const fieldName = String(schema?.name ?? schema?.label ?? '').trim()
      const table = fieldName ? asRecord(section?.[fieldName]) : null
      const tableSource = String(table?._source ?? table?.source ?? '').trim()
      const source = tableSortSource(tableSource, sectionSource)
      const qualified = qualifyGroupByPath(sortBy, source)
      if (qualified) out.add(qualified)
    })
  }
}

export function extractMappingPayloadPaths(
  mapping: unknown,
  templateBody?: unknown,
): string[] {
  const paths = new Set<string>()
  collectPathStrings(mapping, paths)
  collectTableItemPaths(mapping, paths)
  collectGroupedRowsTablePaths(mapping, paths)
  collectSectionGroupByPaths(mapping, templateBody, paths)
  collectTableSortByPaths(mapping, templateBody, paths)
  return [...paths].filter((path) => Boolean(path) && !isSyntheticGroupPath(path))
}

export interface MappingBinding {
  field: string
  sourcePath: string
  sourceArrayPath?: string
  columnKey?: string
}

export function extractMappingBindings(mapping: unknown): MappingBinding[] {
  const record = asRecord(mapping)
  if (!record) return []
  const rules = Array.isArray(record.rules)
    ? record.rules
    : Array.isArray(record.mappings)
      ? record.mappings
      : []
  const fromRules: MappingBinding[] = []
  for (const rule of rules) {
    const row = asRecord(rule)
    if (!row) continue
    const field = String(row.field || row.fieldId || '').trim()
    const sourcePath = String(row.sourcePath || '')
      .trim()
      .replace(/^\$payload\.?/, '')
    if (!field || !sourcePath) continue
    const sourceArrayPath = String(row.sourceArrayPath || '').trim()
    const columnKey = String(row.columnKey || '').trim()
    fromRules.push({
      field,
      sourcePath,
      ...(sourceArrayPath ? { sourceArrayPath } : {}),
      ...(columnKey ? { columnKey } : {}),
    })
  }
  if (fromRules.length) return fromRules

  const sections = asRecord(record.sections)
  if (!sections) return []
  const fromSections: MappingBinding[] = []
  for (const section of Object.values(sections)) {
    const fields = asRecord(section)
    if (!fields) continue
    for (const [field, value] of Object.entries(fields)) {
      if (typeof value === 'string' && value.trim()) {
        fromSections.push({
          field,
          sourcePath: value.trim().replace(/^\$payload\.?/, ''),
        })
        continue
      }
      const table = asRecord(value)
      const source = typeof table?._source === 'string' ? table._source.trim() : ''
      const items = asRecord(table?.items)
      if (!source || !items) continue
      for (const [columnKey, nested] of Object.entries(items)) {
        if (typeof nested !== 'string') continue
        const columnPath = nested
          .trim()
          .replace(/^\$payload\.?/, '')
          .replace(/^\$/, '')
        if (!columnPath) continue
        fromSections.push({
          field,
          columnKey,
          sourceArrayPath: source,
          sourcePath: `${source}.${columnPath}`,
        })
      }
    }
  }
  return fromSections
}

function getPathValue(source: unknown, path: string): unknown {
  const parts = path.split('.').map((part) => part.trim()).filter(Boolean)
  let current: unknown = source
  for (const part of parts) {
    if (current == null || typeof current !== 'object' || Array.isArray(current)) {
      return undefined
    }
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

function isBlankMappedValue(value: unknown): boolean {
  if (value == null || value === '' || value === '[object Object]') return true
  const record = asRecord(value)
  return Boolean(record && !(value instanceof Date) && Object.keys(record).length === 0)
}

function formatRelatedDateFields(related: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(related)) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      related[key] = formatDateOnly(value)
    }
  }
}

function formatDateOnly(value: Date): string {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function formatMappedScalar(value: unknown): unknown {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatDateOnly(value)
  }
  if (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(value.trim())
  ) {
    const parsed = new Date(value)
    if (!Number.isNaN(parsed.getTime())) return formatDateOnly(parsed)
  }
  return value
}

async function displayLabelAtPath(
  collection: string,
  path: string,
  value: unknown,
): Promise<unknown> {
  const record = asRecord(value)
  if (!record) return value
  let currentCollection = collection
  const segments = path.split('.').map((part) => part.trim()).filter(Boolean)
  for (const segment of segments) {
    const resolved = await resolveSegmentCollection(currentCollection, segment)
    if (!resolved || resolved.kind !== 'm2o') return value
    currentCollection = resolved.nextCollection
  }
  const template = await displayTemplateFor(currentCollection)
  return renderDisplayTemplate(template, record)
}

async function restoreMappedValuesFromSnapshot(
  collection: string,
  mapping: unknown,
  snapshot: Record<string, unknown>,
  values: Record<string, unknown>,
): Promise<void> {
  for (const binding of extractMappingBindings(mapping)) {
    if (binding.columnKey) continue
    const current = values[binding.field]
    if (asRecord(current) && !(current instanceof Date) && !isBlankMappedValue(current)) {
      values[binding.field] = await displayLabelAtPath(
        collection,
        mappingPathAlternatives(binding.sourcePath)[0] || binding.sourcePath,
        current,
      )
      continue
    }
    if (!isBlankMappedValue(current)) {
      values[binding.field] = formatMappedScalar(current)
      continue
    }
    for (const path of mappingPathAlternatives(binding.sourcePath)) {
      const snap = getPathValue(snapshot, path)
      if (asRecord(snap) && !(snap instanceof Date)) {
        values[binding.field] = await displayLabelAtPath(collection, path, snap)
        break
      }
      if (snap != null && snap !== '') {
        values[binding.field] = formatMappedScalar(snap)
        break
      }
    }
  }
}

function renderDisplayTemplate(
  template: string | null | undefined,
  record: Record<string, unknown>,
): string {
  const source = String(template || '').trim()
  if (source) {
    const rendered = source.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_match, key: string) => {
      const value = record[key]
      if (value == null) return ''
      if (typeof value === 'object') return ''
      return String(value)
    }).trim()
    if (rendered) return rendered
  }
  for (const key of ['description', 'name', 'title', 'code', 'label']) {
    const value = record[key]
    if (value != null && String(value).trim()) return String(value).trim()
  }
  return fkId(record.id) || ''
}

const displayTemplateCache = new Map<string, string | null>()

async function displayTemplateFor(collection: string): Promise<string | null> {
  const cached = displayTemplateCache.get(collection)
  if (cached !== undefined) return cached
  try {
    const meta = await loadEntityMeta(collection)
    const template = meta?.displayTemplate ?? null
    displayTemplateCache.set(collection, template)
    return template
  } catch {
    displayTemplateCache.set(collection, null)
    return null
  }
}

async function expandM2ODeep(
  collection: string,
  rows: Record<string, unknown>[],
  access: RecordAccess,
  depth: number,
): Promise<void> {
  if (depth <= 0 || rows.length === 0) return
  const relations = await loadM2ORelations(collection)
  for (const rel of relations) {
    const ids = [
      ...new Set(
        rows
          .map((row) => fkId(row[rel.fieldApiName]))
          .filter((id): id is string => Boolean(id)),
      ),
    ]
    if (!ids.length) continue
    let related: Record<string, unknown>[] = []
    try {
      const listed = await findManyRecords(rel.relatedEntityApiName, {
        filter: { id: { _in: ids } },
        fields: null,
        limit: ids.length,
        access,
      })
      related = listed.nodes
    } catch {
      related = []
    }
    const byId = new Map<string, Record<string, unknown>>()
    for (const node of related) {
      const id = fkId(node.id)
      if (id) byId.set(id, node)
    }
    for (const row of rows) {
      const id = fkId(row[rel.fieldApiName])
      if (!id) continue
      row[rel.fieldApiName] = byId.get(id) ?? row[rel.fieldApiName]
    }
    await expandM2ODeep(rel.relatedEntityApiName, related, access, depth - 1)
  }
}

async function attachReverseChildren(
  collection: string,
  rows: Record<string, unknown>[],
  access: RecordAccess,
  hopsLeft: number,
  relatedInclude: RelatedIncludeMap | null,
): Promise<void> {
  if (hopsLeft <= 0 || rows.length === 0) return
  const parentIds = [
    ...new Set(rows.map((row) => fkId(row.id)).filter((id): id is string => Boolean(id))),
  ]
  if (!parentIds.length) return

  const children = await loadReverseM2OChildren(collection)
  for (const child of children) {
    if (isFilesJunction(child.childEntityApiName)) continue
    let listed: Record<string, unknown>[] = []
    try {
      const result = await findManyRecords(child.childEntityApiName, {
        filter: {
          [child.fkFieldApiName]:
            parentIds.length === 1 ? { _eq: parentIds[0] } : { _in: parentIds },
        },
        fields: null,
        limit: CHILD_LIST_LIMIT,
        access,
      })
      listed = result.nodes
    } catch {
      listed = []
    }

    const allowed = relatedInclude?.[child.childEntityApiName]
    if (allowed) {
      const allow = new Set(allowed)
      listed = listed.filter((row) => {
        const id = fkId(row.id)
        return Boolean(id && allow.has(id))
      })
    }

    await expandM2ODeep(child.childEntityApiName, listed, access, M2O_EXPAND_DEPTH)
    await attachReverseChildren(
      child.childEntityApiName,
      listed,
      access,
      hopsLeft - 1,
      relatedInclude,
    )

    const key = relationKey(child.childEntityApiName, child.fkFieldApiName)
    const byParent = new Map<string, Record<string, unknown>[]>()
    for (const row of listed) {
      const parentId = fkId(row[child.fkFieldApiName])
      if (!parentId) continue
      const bucket = byParent.get(parentId) ?? []
      bucket.push(row)
      byParent.set(parentId, bucket)
    }
    for (const parent of rows) {
      const parentId = fkId(parent.id)
      parent[key] = parentId ? (byParent.get(parentId) ?? []) : []
    }
  }
}

async function resolveSegmentCollection(
  collection: string,
  segment: string,
): Promise<{ nextCollection: string; kind: 'm2o' | 'child' } | null> {
  const m2o = await loadM2ORelations(collection)
  const m2oHit = m2o.find((rel) => rel.fieldApiName === segment)
  if (m2oHit) {
    return { nextCollection: m2oHit.relatedEntityApiName, kind: 'm2o' }
  }
  const children = await loadReverseM2OChildren(collection)
  const childHit = children.find(
    (rel) => relationKey(rel.childEntityApiName, rel.fkFieldApiName) === segment,
  )
  if (childHit) {
    return { nextCollection: childHit.childEntityApiName, kind: 'child' }
  }
  return null
}

function pathHasNestedDependent(path: string, allPaths: string[]): boolean {
  const prefix = `${path}.`
  return allPaths.some((candidate) => candidate.startsWith(prefix))
}

async function labelValueAtPath(
  collection: string,
  current: unknown,
  segments: string[],
  allPaths: string[] = [],
  prefix = '',
): Promise<void> {
  if (current == null || segments.length === 0) return
  if (Array.isArray(current)) {
    for (const item of current) {
      await labelValueAtPath(collection, item, segments, allPaths, prefix)
    }
    return
  }
  const record = asRecord(current)
  if (!record) return
  const [head, ...rest] = segments
  if (!head) return
  const resolved = await resolveSegmentCollection(collection, head)
  if (!resolved) return
  const next = record[head]
  const path = prefix ? `${prefix}.${head}` : head
  if (rest.length === 0 && resolved.kind === 'm2o') {
    const related = asRecord(next)
    if (!related) return
    const template = await displayTemplateFor(resolved.nextCollection)
    const label = renderDisplayTemplate(template, related)
    if (pathHasNestedDependent(path, allPaths)) {
      related.__coreEngineDisplayLabel = label
      formatRelatedDateFields(related)
      return
    }
    record[head] = label
    return
  }
  await labelValueAtPath(resolved.nextCollection, next, rest, allPaths, path)
}

export async function applyMappingDisplayLabels(
  collection: string,
  payload: Record<string, unknown>,
  paths: string[],
): Promise<void> {
  const unique = [...new Set(paths.map((path) => path.trim()).filter(Boolean))]
  unique.sort((a, b) => b.split('.').length - a.split('.').length)
  for (const path of unique) {
    await labelValueAtPath(collection, payload, path.split('.').filter(Boolean), unique)
  }
}

function templateShape(body: unknown): {
  blocks: unknown[]
  fieldSchemas: Record<string, unknown>
} {
  const record = asRecord(body) ?? {}
  return {
    blocks: Array.isArray(record.blocks) ? record.blocks : [],
    fieldSchemas: asRecord(record.fieldSchemas) ?? {},
  }
}

function rulesFromStoredMapping(
  mapping: Record<string, unknown>,
  template: { blocks: unknown[]; fieldSchemas: Record<string, unknown> },
): unknown[] {
  if (Array.isArray(mapping.rules) && mapping.rules.length > 0) {
    return mapping.rules
  }
  if (Array.isArray(mapping.mappings) && mapping.mappings.length > 0) {
    return mapping.mappings
  }
  try {
    const parsed = parseMappingResultToRules(
      mapping as never,
      template.blocks as never,
      template.fieldSchemas as never,
    )
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function flattenFieldsExport(fieldsExport: Record<string, unknown>): Record<string, unknown> {
  const values = asRecord(fieldsExport.values)
  if (values) return { ...values }
  const sections = asRecord(fieldsExport.sections)
  if (!sections) return {}
  const out: Record<string, unknown> = {}
  for (const section of Object.values(sections)) {
    const row = asRecord(section)
    if (!row) continue
    Object.assign(out, row)
  }
  return out
}

export async function loadDocGeneratePayload(
  collectionName: string,
  recordId: string,
  access: RecordAccess,
  relatedInclude: RelatedIncludeMap | null,
): Promise<Record<string, unknown>> {
  const record = await findOneRecord(collectionName, recordId, null, access)
  const payload = structuredClone(record) as Record<string, unknown>
  await expandM2ODeep(collectionName, [payload], access, M2O_EXPAND_DEPTH)
  await attachReverseChildren(
    collectionName,
    [payload],
    access,
    DOC_MAPPING_CHILD_LEVELS,
    relatedInclude,
  )
  return payload
}

export async function buildMappedGenerateDocument(input: {
  collectionName: string
  recordId: string
  access: RecordAccess
  fieldMapping: unknown
  templateBody: unknown
  relatedInclude: RelatedIncludeMap | null
}): Promise<MappedGenerateDocument | null> {
  if (!hasTemplateFieldMapping(input.fieldMapping)) return null
  const mapping = asRecord(input.fieldMapping)
  if (!mapping) return null

  const payload = await loadDocGeneratePayload(
    input.collectionName,
    input.recordId,
    input.access,
    input.relatedInclude,
  )
  const paths = extractMappingPayloadPaths(mapping, input.templateBody)
  const snapshot = structuredClone(payload)
  await applyMappingDisplayLabels(input.collectionName, payload, paths)
  await sortPayloadByRelatedListOrder(input.collectionName, payload)

  const template = templateShape(input.templateBody)
  const resolvedMapping =
    asRecord(resolveMappingFallbackPaths(mapping, snapshot)) ?? mapping
  let spec: unknown
  if (isFieldMappingSpec(resolvedMapping)) {
    spec = normalizeFieldMappingSpec(resolvedMapping as never)
  } else {
    const rules = rulesFromStoredMapping(resolvedMapping, template)
    if (!rules.length) return null
    spec = normalizeFieldMappingSpec({ rules, expression: '' } as never)
  }

  const mapped = applyFieldMapping(payload as never, spec as never, template as never) as {
    fieldsExport?: Record<string, unknown>
  }
  const fieldsExport =
    mapped.fieldsExport && typeof mapped.fieldsExport === 'object'
      ? mapped.fieldsExport
      : { kind: 'field', values: {} }
  const values = flattenFieldsExport(fieldsExport)
  await restoreMappedValuesFromSnapshot(
    input.collectionName,
    mapping,
    snapshot,
    values,
  )
  const exportValues = asRecord(fieldsExport.values)
  if (exportValues) Object.assign(exportValues, values)
  const exportSections = asRecord(fieldsExport.sections)
  if (exportSections) {
    for (const section of Object.values(exportSections)) {
      const row = asRecord(section)
      if (row) Object.assign(row, values)
    }
  } else if (!exportValues) {
    fieldsExport.values = values
  }
  return {
    values,
    fieldsExport,
  }
}
