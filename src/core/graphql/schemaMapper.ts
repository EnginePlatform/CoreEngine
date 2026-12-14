import type {
  CollectionDefinition,
  FieldDefinition,
  RelationDefinition,
} from '@/interfaces'

export interface RegistryFieldDto {
  id: string
  apiName: string
  label: string
  type: string
  interface: string
  options?: Record<string, unknown> | null
  displayOptions?: Record<string, unknown> | null
  labelTranslations?: Array<{ language: string; label: string }>
  required: boolean
  readonly: boolean
  hidden: boolean
  sort: number
  isSystem: boolean
  isUnique?: boolean
  sensitivity?: number | null
  restricted?: boolean | null
  writeRestricted?: boolean | null
}

export interface RegistryRelationDto {
  id: string
  kind: string
  fieldApiName: string
  relatedEntityApiName?: string | null
  junctionEntityApiName?: string | null
  allowedEntityApiNames: string[]
  meta?: Record<string, unknown> | null
}

export interface RegistryEntityDto {
  id: string
  apiName: string
  label: string
  note?: string | null
  icon?: string | null
  singleton: boolean
  group?: string | null
  displayTemplate?: string | null
  backendTarget: string
  backendConfig?: Record<string, unknown> | null
  uniqueGroups?: Array<{ name: string; fields: string[] }> | null
  labelTranslations?: Array<{ language: string; label: string }>
  hidden: boolean
  accountability?: string | null
  internal?: boolean | null
  /** Effective share-across-locations flag (config or always-shared objects). */
  shareAcrossLocations?: boolean | null
  fields: RegistryFieldDto[]
  relations: RegistryRelationDto[]
}

const ALWAYS_SHARED_ACROSS_LOCATIONS = new Set([
  'profile',
  'doc_template',
  'doc_template_snapshot',
  'doc_value',
  'doc_value_set',
])

function readShareAcrossLocationsFlag(entity: RegistryEntityDto): boolean {
  if (typeof entity.shareAcrossLocations === 'boolean') {
    return entity.shareAcrossLocations
  }
  const config = entity.backendConfig ?? {}
  const raw =
    config.shareAcrossLocations ??
    config.shareAcrossRegions ??
    config.share_across_regions ??
    config.sharedAcrossRegions
  if (raw === true || raw === 'true' || raw === 1 || raw === '1') return true
  return ALWAYS_SHARED_ACROSS_LOCATIONS.has(
    entity.apiName.trim().toLowerCase(),
  )
}

function readDefaultFieldSensitivityFlag(
  config: Record<string, unknown> | null | undefined,
): number {
  const raw = config?.defaultFieldSensitivity ?? config?.default_field_sensitivity
  const num = Math.trunc(Number(raw))
  if (!Number.isFinite(num) || num <= 0) return 0
  return Math.min(num, 2)
}

function readOwnerRowSecurityFlag(
  config: Record<string, unknown> | null | undefined,
): boolean {
  const raw = config?.rowLevelSecurity ?? config?.row_level_security
  return raw === 'owner'
}

function readArchiveEnabledFlag(
  config: Record<string, unknown> | null | undefined,
): boolean {
  const archive = config?.archive
  if (!archive || typeof archive !== 'object' || Array.isArray(archive)) {
    return false
  }
  return (archive as Record<string, unknown>).enabled === true
}

function mapFieldTypeToSchema(type: string): string {
  switch (type.toUpperCase()) {
    case 'INTEGER':
      return 'integer'
    case 'FLOAT':
      return 'float'
    case 'BOOLEAN':
      return 'boolean'
    case 'UUID':
      return 'uuid'
    case 'JSON':
      return 'json'
    case 'DATETIME':
      return 'timestamp'
    case 'DATE':
      return 'date'
    case 'TIME':
      return 'time'
    case 'TEXT':
      return 'text'
    case 'ALIAS':
      return 'alias'
    default:
      return 'string'
  }
}

function inferSpecial(iface: string): string[] | null {
  const value = iface.toLowerCase()
  if (value.includes('m2a')) return ['m2a']
  if (value.includes('files') || value === 'files') return ['files']
  if (value === 'file' || value.includes('file-image')) return ['file']
  if (value.includes('m2m')) return ['m2m']
  if (value.includes('o2m')) return ['o2m']
  if (value.includes('m2o')) return ['m2o']
  if (value === 'address' || value.includes('address')) return ['address']
  if (value === 'json-list' || value.includes('json-list')) return ['json-list']
  if (value === 'json-sensitivity' || value.includes('json-sensitivity')) {
    return ['json-sensitivity']
  }
  return null
}

/** Canonicalize Directus/legacy interface names used in the registry. */
export function normalizeFieldInterface(iface: string): string {
  const value = String(iface || '').toLowerCase().trim()
  if (value === 'select') return 'select-dropdown'
  if (value === 'textarea') return 'input-multiline'
  if (value === 'editor') return 'input-rich-text-html'
  if (value === 'datepicker') return 'datetime'
  if (value === 'toggle') return 'boolean'
  if (value === 'password') return 'input-hash'
  if (value === 'file') return 'file'
  if (value === 'files') return 'files'
  if (value === 'm2a') return 'list-m2a'
  if (value === 'm2o') return 'select-dropdown-m2o'
  if (value === 'o2m') return 'list-o2m'
  if (value === 'm2m') return 'list-m2m'
  if (value === 'currency') return 'currency'
  if (value === 'address') return 'address'
  if (value === 'json-list') return 'json-list'
  if (value === 'json-sensitivity') return 'json-sensitivity'
  if (value === 'input-code') return 'input-code'
  if (value === 'input' || !value) return 'input'
  return iface
}

export function mapRegistryEntityToCollection(
  entity: RegistryEntityDto,
): CollectionDefinition {
  const description =
    (typeof entity.note === 'string' && entity.note.trim()
      ? entity.note.trim()
      : null) ??
    (typeof entity.backendConfig?.note === 'string' &&
    entity.backendConfig.note.trim()
      ? String(entity.backendConfig.note).trim()
      : null)
  return {
    collection: entity.apiName,
    meta: {
      hidden: entity.hidden,
      singleton: entity.singleton,
      icon: entity.icon ?? null,
      // Display label for Object Manager / navigation (entities.label).
      note: entity.label,
      description,
      display_template: entity.displayTemplate ?? null,
      group: entity.group ?? null,
      translations: (entity.labelTranslations ?? []).map((row) => ({
        language: row.language,
        translation: row.label,
      })),
      unique_groups: entity.uniqueGroups ?? [],
      // null = Do Not Track; only default to 'all' when the key is unset.
      accountability:
        entity.accountability !== undefined
          ? entity.accountability
          : entity.backendConfig && 'accountability' in entity.backendConfig
            ? (entity.backendConfig.accountability as string | null)
            : 'all',
      internal:
        entity.internal === true ||
        entity.backendConfig?.internal === true,
      share_across_locations: readShareAcrossLocationsFlag(entity),
      backend_target: entity.backendTarget
        ? String(entity.backendTarget)
        : null,
      default_field_sensitivity: readDefaultFieldSensitivityFlag(
        entity.backendConfig,
      ),
      owner_row_security: readOwnerRowSecurityFlag(entity.backendConfig),
      archive_enabled: readArchiveEnabledFlag(entity.backendConfig),
    },
    schema: { name: entity.apiName },
  }
}

function coerceRegistryOptions(
  value: unknown,
): Record<string, unknown> | null {
  if (!value) return null
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      return null
    }
    return null
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

export function mapRegistryFieldToSchema(
  entityApiName: string,
  field: RegistryFieldDto,
): FieldDefinition {
  return {
    collection: entityApiName,
    field: field.apiName,
    type: mapFieldTypeToSchema(field.type),
    meta: {
      interface: normalizeFieldInterface(field.interface),
      options: coerceRegistryOptions(field.options),
      display_options: coerceRegistryOptions(field.displayOptions),
      required: field.required,
      readonly: field.readonly,
      hidden: field.hidden,
      sort: field.sort,
      special: inferSpecial(field.interface),
      note: field.label,
      unique: Boolean(field.isUnique),
      sensitivity: field.sensitivity ?? 0,
      restricted: Boolean(field.restricted),
      writeRestricted: Boolean(field.writeRestricted),
      translations: (field.labelTranslations ?? []).map((row) => ({
        language: row.language,
        translation: row.label,
      })),
    },
    schema: {
      is_primary_key: field.apiName === 'id',
      foreign_key_table: null,
      foreign_key_column: null,
      default_value: (() => {
        const options = (field.options as Record<string, unknown> | null) ?? null
        if (!options) return undefined
        if (options.default !== undefined) return options.default
        if (options.defaultValue !== undefined) return options.defaultValue
        return undefined
      })(),
    },
  }
}

export function mapRegistryRelationToSchema(
  entityApiName: string,
  relation: RegistryRelationDto,
): RelationDefinition {
  const meta = {
    ...(relation.meta ?? {}),
  } as NonNullable<RelationDefinition['meta']>

  if ((relation.allowedEntityApiNames ?? []).length > 0) {
    meta.one_allowed_collections = relation.allowedEntityApiNames
  }
  if (relation.kind === 'M2A') {
    // Parent-side M2A: one_* is the parent entity/field; many_* is the junction.
    // Do not overwrite seeded meta.one_collection with the junction name.
    if (relation.junctionEntityApiName) {
      meta.many_collection =
        meta.many_collection ?? relation.junctionEntityApiName
    }
    meta.one_collection = meta.one_collection ?? entityApiName
    meta.one_field = meta.one_field ?? relation.fieldApiName
  }

  if (relation.kind === 'M2M') {
    if (relation.junctionEntityApiName) {
      meta.many_collection =
        meta.many_collection ?? relation.junctionEntityApiName
    }
    meta.one_collection = meta.one_collection ?? entityApiName
    meta.one_field = meta.one_field ?? relation.fieldApiName
    meta.kind = 'M2M'
  }

  return {
    collection: entityApiName,
    field: relation.fieldApiName,
    related_collection: relation.relatedEntityApiName ?? null,
    meta,
  }
}

export function flattenRegistrySnapshot(entities: RegistryEntityDto[]): {
  collections: CollectionDefinition[]
  fields: FieldDefinition[]
  relations: RelationDefinition[]
} {
  const collections: CollectionDefinition[] = []
  const fields: FieldDefinition[] = []
  const relations: RelationDefinition[] = []

  for (const entity of entities) {
    collections.push(mapRegistryEntityToCollection(entity))
    for (const field of entity.fields ?? []) {
      fields.push(mapRegistryFieldToSchema(entity.apiName, field))
    }
    for (const relation of entity.relations ?? []) {
      relations.push(mapRegistryRelationToSchema(entity.apiName, relation))
    }
  }

  return { collections, fields, relations }
}
