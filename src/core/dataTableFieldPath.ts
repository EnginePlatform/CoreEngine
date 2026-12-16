import { effectiveDateDisplayFormat } from '@/core/dateFormatting'
import {
  fieldDisplayTemplate,
  keysEqual,
} from '@/core/childLookupOptions'
import type {
  FieldDefinition,
  RelationDefinition,
  PrimeVueComponentType,
} from '@/interfaces'
import {
  extractTemplateFields,
  humanizeFieldName,
  relatedRecordDisplayField,
  relatedRecordFallbackLabel,
  choiceValueLabel,
  renderTemplateLabel,
  shouldUseTemplateForRelatedLabel,
} from '@/modules/entities/utils/recordDisplay'
import { readPath } from '@/core/utils/object'
import {
  findRelationForField,
  mapFieldTypeToComponent,
} from '@/modules/entities/utils/fieldMapper'

export interface ResolvedDataTableFieldPath {
  path: string
  rootField: string
  nestedField?: string
  rootDefinition: FieldDefinition
  nestedDefinition?: FieldDefinition
  /** Collection where the displayed value field is defined. */
  valueCollection: string
  relatedCollection?: string
  component?: PrimeVueComponentType
  template?: string
  format?: string
  requestFields: string[]
}

export function isNestedFieldPath(path: string): boolean {
  return path.includes('.')
}

export function rootFieldName(path: string): string {
  return path.split('.')[0] ?? path
}

export function resolveColumnFieldPath(
  collection: string,
  path: string,
  fields: FieldDefinition[],
  relations: RelationDefinition[],
  relatedFieldsByCollection: Record<string, FieldDefinition[]> = {},
): ResolvedDataTableFieldPath | null {
  const trimmedPath = path.trim()
  if (!trimmedPath) return null

  const parts = trimmedPath.split('.').filter(Boolean)
  const rootSegment = parts[0]
  if (!rootSegment) return null

  const rootDefinition = fields.find((field) =>
    keysEqual(field.field, rootSegment),
  )
  if (!rootDefinition) return null

  const rootField = rootDefinition.field
  const rootRelation = findRelationForField(rootDefinition, relations)

  if (parts.length === 1) {
    const component = mapFieldTypeToComponent(rootDefinition, rootRelation) as
      | PrimeVueComponentType
      | null
    const template =
      typeof rootDefinition.meta?.options?.template === 'string'
        ? rootDefinition.meta.options.template
        : undefined
    const isDateType = ['date', 'dateTime', 'timestamp'].includes(rootDefinition.type)
    const format = isDateType
      ? effectiveDateDisplayFormat(undefined, rootDefinition)
      : undefined

    return {
      path: rootField,
      rootField,
      rootDefinition,
      valueCollection: collection,
      relatedCollection: rootRelation?.related_collection ?? undefined,
      component: component ?? undefined,
      template,
      format,
      requestFields: buildRootRequestFields(rootField, template),
    }
  }

  // Walk M2O hops: contact.account.price_group.name → value on price_group.name
  const resolvedSegments: string[] = [rootField]
  let valueCollection =
    rootRelation?.related_collection ??
    rootDefinition.schema?.foreign_key_table ??
    ''
  if (!valueCollection) return null

  let nestedDefinition: FieldDefinition | undefined
  let leafRelation = rootRelation

  for (let index = 1; index < parts.length; index += 1) {
    const segment = parts[index]
    const levelFields = relatedFieldsByCollection[valueCollection] ?? []
    const definition = levelFields.find((field) => keysEqual(field.field, segment))
    if (!definition) return null

    nestedDefinition = definition
    resolvedSegments.push(definition.field)
    leafRelation = findRelationForField(definition, relations)

    const isLast = index === parts.length - 1
    if (isLast) break

    const nextCollection =
      leafRelation?.related_collection ?? definition.schema?.foreign_key_table
    if (!nextCollection) return null
    valueCollection = nextCollection
  }

  if (!nestedDefinition) return null

  const nestedRelatedCollection = leafRelation?.related_collection ?? undefined
  const component = mapFieldTypeToComponent(
    nestedDefinition,
    leafRelation,
  ) as PrimeVueComponentType | null
  const template = fieldDisplayTemplate(nestedDefinition)
  const isDateType = ['date', 'dateTime', 'timestamp'].includes(nestedDefinition.type)
  const format = isDateType
    ? effectiveDateDisplayFormat(undefined, nestedDefinition)
    : undefined
  const nestedTargetFields = nestedRelatedCollection
    ? relatedFieldsByCollection[nestedRelatedCollection] ?? []
    : []

  return {
    path: resolvedSegments.join('.'),
    rootField,
    nestedField: nestedDefinition.field,
    rootDefinition,
    nestedDefinition,
    valueCollection,
    relatedCollection: nestedRelatedCollection,
    component: component ?? undefined,
    template,
    format,
    requestFields: buildPathRequestFields(
      resolvedSegments,
      template,
      nestedRelatedCollection,
      nestedTargetFields,
    ),
  }
}

/** @deprecated Prefer {@link buildPathRequestFields} for multi-hop paths. */
export function buildNestedRequestFields(
  rootField: string,
  nestedField: string,
  template?: string,
  nestedRelatedCollection?: string,
  nestedCollectionFields: FieldDefinition[] = [],
): string[] {
  return buildPathRequestFields(
    [rootField, ...nestedField.split('.').filter(Boolean)],
    template,
    nestedRelatedCollection,
    nestedCollectionFields,
  )
}

/** Request fields for a dotted column path (any M2O depth). */
export function buildPathRequestFields(
  segments: string[],
  template?: string,
  leafRelatedCollection?: string,
  leafRelatedFields: FieldDefinition[] = [],
): string[] {
  const parts = segments.map((part) => part.trim()).filter(Boolean)
  if (!parts.length) return []

  const fields = new Set<string>()
  fields.add(parts[0]!)
  fields.add(`${parts[0]}.id`)

  for (let index = 1; index < parts.length; index += 1) {
    const prefix = parts.slice(0, index + 1).join('.')
    fields.add(prefix)
    // Intermediate M2O hops need `.id` for expand; leaf scalar does not.
    if (index < parts.length - 1) {
      fields.add(`${prefix}.id`)
    }
  }

  const leafPath = parts.join('.')
  if (leafRelatedCollection && leafRelatedFields.length > 0) {
    fields.add(`${leafPath}.id`)
    fields.add(
      `${leafPath}.${relatedRecordDisplayField(leafRelatedFields)}`,
    )
  }

  if (template) {
    for (const templateField of extractTemplateFields(template)) {
      fields.add(`${leafPath}.${templateField}`)
    }
  }

  return Array.from(fields)
}

export function collectNestedPathRelatedCollections(
  paths: string[],
  fields: FieldDefinition[],
  relations: RelationDefinition[],
  relatedFieldsByCollection: Record<string, FieldDefinition[]> = {},
): Set<string> {
  const collections = new Set<string>()

  for (const path of paths) {
    if (!isNestedFieldPath(path)) continue

    const parts = path.split('.').filter(Boolean)
    if (parts.length < 2) continue

    let currentFields = fields
    let currentCollection: string | null = null

    for (let index = 0; index < parts.length - 1; index += 1) {
      const segment = parts[index]!
      const definition = currentFields.find((field) =>
        keysEqual(field.field, segment),
      )
      if (!definition) break

      const related =
        findRelationForField(definition, relations)?.related_collection ??
        definition.schema?.foreign_key_table
      if (!related) break

      collections.add(related)
      currentCollection = related
      currentFields = relatedFieldsByCollection[related] ?? []
    }

    // Final segment may itself be M2O (e.g. account.price_group).
    if (currentCollection && parts.length >= 2) {
      const leafSegment = parts[parts.length - 1]!
      const leafDefinition = (
        relatedFieldsByCollection[currentCollection] ?? []
      ).find((field) => keysEqual(field.field, leafSegment))
      const leafRelated =
        leafDefinition &&
        (findRelationForField(leafDefinition, relations)?.related_collection ??
          leafDefinition.schema?.foreign_key_table)
      if (leafRelated) collections.add(leafRelated)
    }
  }

  return collections
}

export function applyNestedColumnValues(
  rendered: Record<string, unknown>,
  sourceRow: Record<string, unknown>,
  resolvedPaths: ResolvedDataTableFieldPath[],
  choiceLabels: Map<string, Map<string, string>>,
): void {
  for (const resolved of resolvedPaths) {
    if (!isNestedFieldPath(resolved.path)) continue

    let value = readPath(sourceRow, resolved.path)
    const labels = choiceLabels.get(resolved.path)
    if (labels) {
      const label = choiceValueLabel(value, labels)
      if (label !== undefined) {
        value = label
      }
    } else if (
      value &&
      typeof value === 'object' &&
      resolved.relatedCollection
    ) {
      const record = value as Record<string, unknown>
      const id = record.id ?? value
      const templateFields = resolved.template
        ? extractTemplateFields(resolved.template)
        : []
      const label =
        resolved.template &&
        shouldUseTemplateForRelatedLabel(resolved.template, templateFields)
          ? renderTemplateLabel(resolved.template, record)
          : relatedRecordFallbackLabel(record, id)
      rendered[resolved.path] = {
        __crmValueType: 'm2o',
        id,
        label,
        relatedCollection: resolved.relatedCollection,
      }
      continue
    }

    if (value !== undefined && value !== null && value !== '') {
      rendered[resolved.path] = value
    }
  }
}

export function resolveNestedCellValue(
  row: Record<string, unknown>,
  path: string,
): unknown {
  if (Object.prototype.hasOwnProperty.call(row, path)) {
    return row[path]
  }
  return readPath(row, path)
}

export function buildRootRequestFields(
  rootField: string,
  template?: string,
): string[] {
  if (!template) return [rootField]

  const fields = new Set<string>([`${rootField}.id`])
  for (const templateField of extractTemplateFields(template)) {
    fields.add(`${rootField}.${templateField}`)
  }
  return Array.from(fields)
}

export function resolveColumnHeader(
  rootDefinition: FieldDefinition,
  nestedDefinition?: FieldDefinition,
): string {
  const rootLabel =
    rootDefinition.meta?.note?.trim() || humanizeFieldName(rootDefinition.field)
  if (!nestedDefinition) return rootLabel

  const nestedLabel =
    nestedDefinition.meta?.note?.trim() || humanizeFieldName(nestedDefinition.field)
  return `${rootLabel} / ${nestedLabel}`
}

export function nestedDisplayFallbackRequestFields(
  rootField: string,
  relatedFields: FieldDefinition[],
): string[] {
  const displayField = relatedRecordDisplayField(relatedFields)
  return [`${rootField}.id`, `${rootField}.${displayField}`]
}
