import type {
  EntityLayoutSchema,
  LayoutFieldMetadata,
  RecordPageComponent,
} from '@/interfaces'
import { matchRecordConditions } from '@/core/recordConditionMatch'

export const SYSTEM_AUDIT_FIELDS = [
  'user_created',
  'user_updated',
  'date_created',
  'date_updated',
] as const

export const SYSTEM_AUDIT_USER_FIELDS = ['user_created', 'user_updated'] as const

/** Nested scalars requested so list cells can show a user name (mirrors record detail). */
export const SYSTEM_AUDIT_USER_DISPLAY_FIELDS = [
  'id',
  'first_name',
  'last_name',
  'email',
] as const

/**
 * Platform-seeded field api_names (entityRegistry SYSTEM_FIELDS + common variants).
 * Used by field pickers to gate system columns behind “Show system fields”.
 */
export const PLATFORM_SYSTEM_FIELD_NAMES = new Set([
  'id',
  'name',
  'is_deleted',
  'is_archived',
  'is_active',
  'user_created',
  'owner_id',
  'location_id',
  'region_id',
  'date_created',
  'user_updated',
  'date_updated',
  'status',
  'created_at',
])

/** System fields that stay visible in Available-fields pickers without the toggle. */
export const ALWAYS_VISIBLE_SYSTEM_FIELD_NAMES = new Set(['name'])

export type SystemAuditFieldName = (typeof SYSTEM_AUDIT_FIELDS)[number]

export function isPlatformSystemFieldName(field: string): boolean {
  return PLATFORM_SYSTEM_FIELD_NAMES.has(String(field || '').trim().toLowerCase())
}

/** True for system fields hidden until “Show system fields” (Name stays visible). */
export function isRequestOnlySystemFieldName(field: string): boolean {
  const key = String(field || '').trim().toLowerCase()
  if (!key || ALWAYS_VISIBLE_SYSTEM_FIELD_NAMES.has(key)) return false
  return PLATFORM_SYSTEM_FIELD_NAMES.has(key)
}

export function isSystemAuditFieldName(field: string): boolean {
  return (SYSTEM_AUDIT_FIELDS as readonly string[]).includes(field)
}

export function isSystemAuditUserFieldName(field: string): boolean {
  return (SYSTEM_AUDIT_USER_FIELDS as readonly string[]).includes(field)
}

export function isSystemAuditLayoutField(field: LayoutFieldMetadata): boolean {
  return isSystemAuditFieldName(field.field)
}

export function isEditableFormLayoutField(field: LayoutFieldMetadata): boolean {
  if (isSystemAuditLayoutField(field)) return false
  if (field.component === 'BlockLayout') return false
  return true
}

/**
 * Whether a layout field is read-only for the given record (toggle and/or
 * readonlyIf conditions). Empty readonlyIf = no conditional effect.
 */
export function isLayoutFieldReadonly(
  field: LayoutFieldMetadata,
  record?: Record<string, unknown> | null,
): boolean {
  if (field.readonly === true) return true
  const conditions = Array.isArray(field.readonlyIf)
    ? field.readonlyIf.filter((condition) => String(condition?.field ?? '').trim())
    : []
  if (conditions.length === 0) return false
  if (!record) return false
  return matchRecordConditions(record, conditions, field.readonlyIfLogic ?? 'and')
}

/** Path (and similar) record-page components: always-on toggle and/or readonlyIf. */
export function isRecordPagePathReadonly(
  component: Pick<
    RecordPageComponent,
    'readonly' | 'readonlyIf' | 'readonlyIfLogic'
  >,
  record?: Record<string, unknown> | null,
): boolean {
  if (component.readonly === true) return true
  const conditions = Array.isArray(component.readonlyIf)
    ? component.readonlyIf.filter((condition) =>
        String(condition?.field ?? '').trim(),
      )
    : []
  if (conditions.length === 0) return false
  if (!record) return false
  return matchRecordConditions(
    record,
    conditions,
    component.readonlyIfLogic ?? 'and',
  )
}

export function isWritableLayoutField(
  field: LayoutFieldMetadata,
  record?: Record<string, unknown> | null,
): boolean {
  if (isSystemAuditLayoutField(field)) return false
  if (isLayoutFieldReadonly(field, record)) return false
  return true
}

const CLIENT_ONLY_LAYOUT_COMPONENTS = [
  'DataTable',
  'CrmTreeTable',
  'CrmScheduler',
  'CrmActivityLog',
  'CrmDocEngine',
] as const

export function isClientOnlyLayoutField(field: LayoutFieldMetadata): boolean {
  return (CLIENT_ONLY_LAYOUT_COMPONENTS as readonly string[]).includes(field.component)
}

export function isSystemInfoEnabled(schema: EntityLayoutSchema): boolean {
  return schema.systemInfo?.enabled !== false
}

export function filterEditableLayoutFields(
  fields: LayoutFieldMetadata[],
): LayoutFieldMetadata[] {
  return fields.filter(isEditableFormLayoutField)
}
