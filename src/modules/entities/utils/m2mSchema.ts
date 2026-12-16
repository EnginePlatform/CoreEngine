import type { FieldDefinition, RelationDefinition } from '@/interfaces'
import {
  extractRelationFieldId,
  relatedPickerLabel,
} from '@/modules/entities/utils/recordDisplay'

export interface M2MSelectOption {
  label: string
  value: string | number
}

function relationKeysEqual(left: string | null | undefined, right: string): boolean {
  if (!left) return false
  const normalize = (value: string) =>
    value.replace(/[_\s-]/g, '').toLowerCase()
  const a = normalize(left)
  const b = normalize(right)
  if (a === b) return true
  // profile ↔ profile_id (common Setup FK naming)
  const stripId = (value: string) =>
    value.endsWith('id') && value.length > 2 ? value.slice(0, -2) : value
  const sa = stripId(a)
  const sb = stripId(b)
  return sa.length > 0 && sa === sb
}

export function findM2MRelation(
  collection: string,
  field: string,
  relations: RelationDefinition[],
): RelationDefinition | undefined {
  return relations.find((relation) => {
    if (
      relationKeysEqual(relation.collection, collection) &&
      relationKeysEqual(relation.field, field)
    ) {
      return true
    }
    return (
      relationKeysEqual(relation.meta?.one_collection, collection) &&
      relationKeysEqual(relation.meta?.one_field, field)
    )
  })
}

export function isFieldM2M(
  collection: string,
  field: string,
  _fields: FieldDefinition[],
  relations: RelationDefinition[],
): boolean {
  const relation = findM2MRelation(collection, field, relations)
  if (!relation) return false
  const kind = String(relation.meta?.kind ?? '').toUpperCase()
  if (kind === 'M2M') return true
  return Boolean(
    relation.meta?.many_collection &&
      relation.meta?.junction_field &&
      relation.meta?.many_field &&
      relationKeysEqual(relation.meta?.one_field, field),
  )
}

export function m2mJunctionFieldName(
  collection: string,
  field: string,
  relations: RelationDefinition[],
): string | null {
  const relation = findM2MRelation(collection, field, relations)
  const junctionField = relation?.meta?.junction_field
  return typeof junctionField === 'string' && junctionField.trim()
    ? junctionField.trim()
    : null
}

export function m2mJunctionCollectionName(
  collection: string,
  field: string,
  relations: RelationDefinition[],
): string | null {
  const relation = findM2MRelation(collection, field, relations)
  const junctionCollection = relation?.meta?.many_collection
  return typeof junctionCollection === 'string' && junctionCollection.trim()
    ? junctionCollection.trim()
    : null
}

export function m2mParentFkFieldName(
  collection: string,
  field: string,
  relations: RelationDefinition[],
): string | null {
  const relation = findM2MRelation(collection, field, relations)
  const parentFk = relation?.meta?.many_field
  return typeof parentFk === 'string' && parentFk.trim()
    ? parentFk.trim()
    : null
}

function optionLabel(
  value: unknown,
  fallbackId: string,
  template?: string,
): string {
  if (value && typeof value === 'object') {
    const label = relatedPickerLabel(value as Record<string, unknown>, {
      template,
      displayField: 'name',
    }).trim()
    if (label) return label
  }
  return fallbackId
}

/** Comma-separated labels for read-only M2M display. */
export function formatM2MDisplayValue(
  value: unknown,
  junctionField: string | null,
  template?: string,
): string {
  const options = m2mValueToOptions(value, junctionField, template)
  if (!options.length) return '-'
  return options.map((option) => option.label).join(', ')
}

/** Normalize loaded junction rows / option arrays into multi-select options. */
export function m2mValueToOptions(
  value: unknown,
  junctionField: string | null,
  template?: string,
): M2MSelectOption[] {
  if (!Array.isArray(value) || value.length === 0) return []

  const options: M2MSelectOption[] = []
  const seen = new Set<string>()

  for (const entry of value) {
    if (entry == null) continue

    if (typeof entry === 'object') {
      const record = entry as Record<string, unknown>
      if (
        'label' in record &&
        'value' in record &&
        record.value != null &&
        record.value !== ''
      ) {
        const id = String(record.value)
        if (seen.has(id)) continue
        seen.add(id)
        const rawLabel = String(record.label ?? '').trim()
        options.push({
          label: rawLabel || optionLabel(record, id, template),
          value: record.value as string | number,
        })
        continue
      }

      const relatedRaw =
        junctionField && junctionField in record
          ? record[junctionField]
          : record.id
      const relatedId = extractRelationFieldId(relatedRaw)
      if (relatedId == null) continue
      const id = String(relatedId)
      if (seen.has(id)) continue
      seen.add(id)
      options.push({
        label: optionLabel(relatedRaw, id, template),
        value: relatedId,
      })
      continue
    }

    const id = String(entry)
    if (!id || seen.has(id)) continue
    seen.add(id)
    options.push({ label: id, value: entry as string | number })
  }

  return options
}

/**
 * Build nested O2M/M2M write ops from current options vs original junction rows.
 * Creates missing links; deletes removed links (requires original junction ids).
 */
export function m2mOptionsToNestedPayload(
  selected: unknown,
  original: unknown,
  junctionField: string,
): Array<Record<string, unknown>> {
  const selectedOptions = m2mValueToOptions(selected, junctionField)
  const selectedIds = new Set(selectedOptions.map((opt) => String(opt.value)))

  const originalRows = Array.isArray(original) ? original : []
  const nested: Array<Record<string, unknown>> = []
  const keptRelatedIds = new Set<string>()

  for (const row of originalRows) {
    if (!row || typeof row !== 'object') continue
    const record = row as Record<string, unknown>
    const junctionId =
      record.id != null && record.id !== '' ? String(record.id) : null
    const relatedId = extractRelationFieldId(
      junctionField in record ? record[junctionField] : null,
    )
    if (!relatedId) continue
    const relatedKey = String(relatedId)

    if (!selectedIds.has(relatedKey)) {
      if (junctionId) {
        nested.push({ id: junctionId, delete: true })
      }
      continue
    }

    keptRelatedIds.add(relatedKey)
  }

  for (const option of selectedOptions) {
    const relatedKey = String(option.value)
    if (keptRelatedIds.has(relatedKey)) continue
    nested.push({ [junctionField]: option.value })
  }

  return nested
}
