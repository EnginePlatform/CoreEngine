import { createHash } from 'node:crypto'
import type { QueryResultRow } from 'pg'
import { query } from '../db/pool.js'
import type { MeUser } from '../adapters/usersAdapter.js'
import { actorIdFromMe } from '../auth/rolePreview.js'
import { recordConfigAudit, writeConfigAudit } from '../audit/configAuditService.js'

export type SnapshotSectionName =
  | 'entities'
  | 'fields'
  | 'fieldSensitivity'
  | 'automations'
  | 'roles'
  | 'permissions'
  | 'tasks'
  | 'layouts'
  | 'reports'
  | 'dashboards'
  | 'docTemplates'

export type SnapshotSectionHashes = Record<SnapshotSectionName, string>

export type SnapshotConfigSummary = {
  entities: string[]
  roles: Array<{ name: string; isAdmin: boolean }>
  layoutCount: number
  reportCount: number
  dashboardCount: number
  docTemplateCount: number
  taskCount: number
  sectionHashes: SnapshotSectionHashes
  rolePermissionHashes: Record<string, string>
  automationHashes: Record<string, string>
  fieldSensitivity: Record<string, number>
}

export type SnapshotApplyDiff = {
  entitiesAdded: string[]
  entitiesRemoved: string[]
  rolesAdded: string[]
  rolesRemoved: string[]
  promotedAdminRoles: string[]
  demotedAdminRoles: string[]
  permissionRoles: string[]
  automationEntities: string[]
  sensitivityFields: string[]
  sections: SnapshotSectionName[]
}

export type SnapshotApplyAuditMeta = {
  status: 'complete' | 'partial' | 'incomplete'
  failedStep?: string | null
  error?: string | null
  afterReadError?: string | null
  snapshotHash: string
}

const SECTION_NAMES: SnapshotSectionName[] = [
  'entities',
  'fields',
  'fieldSensitivity',
  'automations',
  'roles',
  'permissions',
  'tasks',
  'layouts',
  'reports',
  'dashboards',
  'docTemplates',
]

const EMPTY_HASH = hashJson(null)

function names(rows: Array<{ api_name?: string; name?: string }>, key: 'api_name' | 'name'): string[] {
  return rows
    .map((row) => String(row[key] ?? '').trim())
    .filter(Boolean)
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (!value || typeof value !== 'object') return value
  const input = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(input).sort()) {
    out[key] = sortKeys(input[key])
  }
  return out
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value))
}

export function hashJson(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

/** Stable SHA-256 of the apply body so a later review can match the payload. */
export function hashSnapshotBody(body: unknown): string {
  return hashJson(body)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Optional tables may be absent on older installs; any other read error must fail. */
export function isMissingAuditRelation(error: unknown, table: RegExp): boolean {
  const message = errorMessage(error)
  return table.test(message) && /does not exist/i.test(message)
}

async function queryRequired<T extends QueryResultRow>(sql: string): Promise<T[]> {
  return query<T>(sql)
}

async function queryOptional<T extends QueryResultRow>(
  sql: string,
  missingTable: RegExp,
): Promise<T[]> {
  try {
    return await query<T>(sql)
  } catch (error) {
    if (isMissingAuditRelation(error, missingTable)) return []
    throw error
  }
}

async function countRequired(sql: string): Promise<number> {
  const rows = await query<{ count: string }>(sql)
  return Number(rows[0]?.count || 0)
}

async function countOptional(sql: string, missingTable: RegExp): Promise<number> {
  try {
    return await countRequired(sql)
  } catch (error) {
    if (isMissingAuditRelation(error, missingTable)) return 0
    throw error
  }
}

async function requireConfigAudit(
  me: MeUser,
  options: {
    action: 'CREATE' | 'REPLACE'
    summary: string
    before?: Record<string, unknown> | null
    after?: Record<string, unknown> | null
  },
): Promise<string> {
  const id = await writeConfigAudit({
    action: options.action,
    resourceType: 'other',
    resourceKey: 'snapshot:apply',
    summary: options.summary,
    userId: actorIdFromMe(me),
    before: options.before,
    after: options.after,
  })
  if (!id) {
    throw new Error('Snapshot apply audit write failed')
  }
  return id
}

function emptySectionHashes(): SnapshotSectionHashes {
  return {
    entities: EMPTY_HASH,
    fields: EMPTY_HASH,
    fieldSensitivity: EMPTY_HASH,
    automations: EMPTY_HASH,
    roles: EMPTY_HASH,
    permissions: EMPTY_HASH,
    tasks: EMPTY_HASH,
    layouts: EMPTY_HASH,
    reports: EMPTY_HASH,
    dashboards: EMPTY_HASH,
    docTemplates: EMPTY_HASH,
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

/** Compact live config inventory + section fingerprints for snapshot apply audits. */
export async function readSnapshotConfigSummary(): Promise<SnapshotConfigSummary> {
  const [
    entities,
    fields,
    roles,
    permissions,
    layouts,
    dashboards,
    panels,
    docTemplates,
    tasks,
    layoutCount,
    reportCount,
    dashboardCount,
    docTemplateCount,
    taskCount,
  ] = await Promise.all([
    queryRequired<{
      api_name: string
      label: string | null
      display_template: string | null
      hidden: boolean
      singleton: boolean
      backend_config: unknown
    }>(
      `SELECT api_name, label, display_template, hidden, singleton, backend_config
       FROM public.entities
       WHERE deleted_at IS NULL
       ORDER BY api_name`,
    ),
    queryRequired<{
      entity_api_name: string
      api_name: string
      field_type: string | null
      sensitivity: number | null
    }>(
      `SELECT e.api_name AS entity_api_name, f.api_name, f.field_type, f.sensitivity
       FROM public.fields f
       JOIN public.entities e ON e.id = f.entity_id
       WHERE e.deleted_at IS NULL
       ORDER BY e.api_name, f.api_name`,
    ),
    queryRequired<{ name: string; is_admin: boolean; can_author_reports: boolean }>(
      `SELECT name, COALESCE(is_admin, false) AS is_admin,
              COALESCE(can_author_reports, false) AS can_author_reports
       FROM public.app_roles
       ORDER BY name`,
    ),
    queryRequired<Record<string, unknown>>(
      `SELECT r.name AS role_name, rp.entity_api_name,
              rp.can_create, rp.can_read, rp.can_update, rp.can_delete,
              rp.can_import, rp.can_export, rp.can_view_all, rp.can_modify_all,
              COALESCE(rp.can_view_all_locations, false) AS can_view_all_locations,
              COALESCE(rp.can_see_files, false) AS can_see_files,
              COALESCE(rp.can_upload_files, false) AS can_upload_files,
              COALESCE(rp.can_change_files, false) AS can_change_files,
              COALESCE(rp.can_delete_files, false) AS can_delete_files,
              rp.max_read_sensitivity, rp.max_edit_sensitivity
       FROM public.role_permissions rp
       JOIN public.app_roles r ON r.id = rp.role_id
       ORDER BY r.name, rp.entity_api_name`,
    ),
    queryRequired<{
      entity_api_name: string
      group_key: string
      sub_group: string | null
      role_id: string | null
      payload: unknown
    }>(
      `SELECT entity_api_name, group_key, sub_group, role_id::text AS role_id, payload
       FROM public.layout_settings
       ORDER BY entity_api_name, group_key, COALESCE(sub_group, ''), COALESCE(role_id::text, ''), id`,
    ),
    queryOptional<Record<string, unknown>>(
      `SELECT backend_dashboard_id, name, icon, note, color
       FROM public.app_dashboards
       ORDER BY name, backend_dashboard_id`,
      /app_dashboards/i,
    ),
    queryOptional<Record<string, unknown>>(
      `SELECT backend_panel_id, dashboard_id, name, icon, color, show_header, note, type,
              position_x, position_y, width, height, options
       FROM public.app_panels
       ORDER BY dashboard_id, backend_panel_id`,
      /app_panels/i,
    ),
    queryOptional<Record<string, unknown>>(
      `SELECT name, collection, description, body, field_mapping, role, output_format,
              hide_empty, attach_file, archived
       FROM crm_schema.doc_template
       ORDER BY name, collection`,
      /doc_template/i,
    ),
    queryOptional<Record<string, unknown>>(
      `SELECT key, name, job_type, cron, schedule, timezone, enabled, params, description
       FROM public.app_scheduled_tasks
       ORDER BY key`,
      /app_scheduled_tasks/i,
    ),
    countRequired(`SELECT count(*)::text AS count FROM public.layout_settings`),
    countRequired(
      `SELECT count(*)::text AS count FROM public.layout_settings WHERE group_key = 'report'`,
    ),
    countOptional(
      `SELECT count(*)::text AS count FROM public.app_dashboards`,
      /app_dashboards/i,
    ),
    countOptional(
      `SELECT count(*)::text AS count FROM crm_schema.doc_template`,
      /doc_template/i,
    ),
    countOptional(
      `SELECT count(*)::text AS count FROM public.app_scheduled_tasks`,
      /app_scheduled_tasks/i,
    ),
  ])

  const rolePermissionHashes: Record<string, string> = {}
  const permissionsByRole = new Map<string, unknown[]>()
  for (const row of permissions) {
    const roleName = String(row.role_name ?? '').trim()
    if (!roleName) continue
    const list = permissionsByRole.get(roleName) ?? []
    list.push(row)
    permissionsByRole.set(roleName, list)
  }
  for (const role of roles) {
    const roleName = String(role.name || '').trim()
    if (!roleName) continue
    rolePermissionHashes[roleName] = hashJson(permissionsByRole.get(roleName) ?? [])
  }

  const automationHashes: Record<string, string> = {}
  const fieldSensitivity: Record<string, number> = {}
  for (const entity of entities) {
    const apiName = String(entity.api_name || '').trim()
    if (!apiName) continue
    automationHashes[apiName] = hashJson(asRecord(entity.backend_config).automations ?? [])
  }
  for (const field of fields) {
    const key = `${String(field.entity_api_name || '').trim()}.${String(field.api_name || '').trim()}`
    if (key === '.') continue
    fieldSensitivity[key] = Number(field.sensitivity ?? 0)
  }

  const uiLayouts = layouts.filter((row) => String(row.group_key) !== 'report')
  const reportLayouts = layouts.filter((row) => String(row.group_key) === 'report')

  return {
    entities: names(entities, 'api_name'),
    roles: roles.map((row) => ({
      name: String(row.name || '').trim(),
      isAdmin: row.is_admin === true,
    })),
    layoutCount,
    reportCount,
    dashboardCount,
    docTemplateCount,
    taskCount,
    sectionHashes: {
      entities: hashJson(
        entities.map((row) => ({
          api_name: row.api_name,
          label: row.label,
          display_template: row.display_template,
          hidden: row.hidden,
          singleton: row.singleton,
          backend_config: row.backend_config,
        })),
      ),
      fields: hashJson(fields),
      fieldSensitivity: hashJson(fieldSensitivity),
      automations: hashJson(automationHashes),
      roles: hashJson(
        roles.map((row) => ({
          name: row.name,
          is_admin: row.is_admin,
          can_author_reports: row.can_author_reports,
        })),
      ),
      permissions: hashJson(permissions),
      tasks: hashJson(tasks),
      layouts: hashJson(uiLayouts),
      reports: hashJson(reportLayouts),
      dashboards: hashJson({ dashboards, panels }),
      docTemplates: hashJson(docTemplates),
    },
    rolePermissionHashes,
    automationHashes,
    fieldSensitivity,
  }
}

export function promotedAdminRoleNames(
  before: SnapshotConfigSummary,
  after: SnapshotConfigSummary,
): string[] {
  const wasAdmin = new Set(
    before.roles.filter((role) => role.isAdmin).map((role) => role.name.toLowerCase()),
  )
  return after.roles
    .filter((role) => role.isAdmin && !wasAdmin.has(role.name.toLowerCase()))
    .map((role) => role.name)
}

function listDiff(before: string[], after: string[]): { added: string[]; removed: string[] } {
  const beforeSet = new Set(before.map((value) => value.toLowerCase()))
  const afterSet = new Set(after.map((value) => value.toLowerCase()))
  return {
    added: after.filter((value) => !beforeSet.has(value.toLowerCase())),
    removed: before.filter((value) => !afterSet.has(value.toLowerCase())),
  }
}

function changedHashKeys(
  before: Record<string, string>,
  after: Record<string, string>,
): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...keys]
    .filter((key) => (before[key] ?? EMPTY_HASH) !== (after[key] ?? EMPTY_HASH))
    .sort((a, b) => a.localeCompare(b))
}

export function diffSnapshotConfig(
  before: SnapshotConfigSummary,
  after: SnapshotConfigSummary,
): SnapshotApplyDiff {
  const entityDiff = listDiff(before.entities, after.entities)
  const roleDiff = listDiff(
    before.roles.map((role) => role.name),
    after.roles.map((role) => role.name),
  )
  const isAdmin = new Set(
    after.roles.filter((role) => role.isAdmin).map((role) => role.name.toLowerCase()),
  )
  const sensitivityKeys = new Set([
    ...Object.keys(before.fieldSensitivity),
    ...Object.keys(after.fieldSensitivity),
  ])
  return {
    entitiesAdded: entityDiff.added,
    entitiesRemoved: entityDiff.removed,
    rolesAdded: roleDiff.added,
    rolesRemoved: roleDiff.removed,
    promotedAdminRoles: promotedAdminRoleNames(before, after),
    demotedAdminRoles: before.roles
      .filter((role) => role.isAdmin && !isAdmin.has(role.name.toLowerCase()))
      .map((role) => role.name),
    permissionRoles: changedHashKeys(before.rolePermissionHashes, after.rolePermissionHashes),
    automationEntities: changedHashKeys(before.automationHashes, after.automationHashes),
    sensitivityFields: [...sensitivityKeys]
      .filter(
        (key) =>
          (before.fieldSensitivity[key] ?? null) !== (after.fieldSensitivity[key] ?? null),
      )
      .sort((a, b) => a.localeCompare(b)),
    sections: SECTION_NAMES.filter(
      (section) =>
        (before.sectionHashes[section] ?? EMPTY_HASH) !==
        (after.sectionHashes[section] ?? EMPTY_HASH),
    ),
  }
}

function persistSummary(summary: SnapshotConfigSummary): Record<string, unknown> {
  return {
    entities: summary.entities,
    roles: summary.roles,
    layoutCount: summary.layoutCount,
    reportCount: summary.reportCount,
    dashboardCount: summary.dashboardCount,
    docTemplateCount: summary.docTemplateCount,
    taskCount: summary.taskCount,
    sectionHashes: summary.sectionHashes,
    rolePermissionHashes: summary.rolePermissionHashes,
    automationHashes: summary.automationHashes,
    fieldSensitivityHash: summary.sectionHashes.fieldSensitivity,
  }
}

function changedSummaryBits(diff: SnapshotApplyDiff): string[] {
  return [
    diff.promotedAdminRoles.length ? `promoted admin: ${diff.promotedAdminRoles.join(', ')}` : null,
    diff.permissionRoles.length ? `permissions: ${diff.permissionRoles.join(', ')}` : null,
    diff.automationEntities.length ? `automations: ${diff.automationEntities.join(', ')}` : null,
    diff.sensitivityFields.length
      ? `field sensitivity: ${diff.sensitivityFields.slice(0, 8).join(', ')}`
      : null,
    diff.sections.length ? `sections: ${diff.sections.join(', ')}` : null,
  ].filter((bit): bit is string => Boolean(bit))
}

export async function auditSnapshotApplyStart(
  me: MeUser,
  before: SnapshotConfigSummary,
  snapshotHash: string,
): Promise<string> {
  return requireConfigAudit(me, {
    action: 'CREATE',
    summary: `Started config snapshot apply; snapshot ${snapshotHash.slice(0, 12)}`,
    before: persistSummary(before),
    after: {
      status: 'started',
      snapshotHash,
    },
  })
}

export async function auditSnapshotApply(
  me: MeUser,
  before: SnapshotConfigSummary,
  after: SnapshotConfigSummary | null,
  meta: SnapshotApplyAuditMeta,
): Promise<void> {
  const incomplete = meta.status === 'incomplete' || after == null
  const diff = after ? diffSnapshotConfig(before, after) : null
  const statusLabel = incomplete
    ? 'Incomplete snapshot apply audit'
    : meta.status === 'partial'
      ? 'Partial snapshot apply'
      : 'Applied config snapshot'
  const inventory = after ?? before
  const summary = [
    `${statusLabel} (${inventory.entities.length} entities, ${inventory.roles.length} roles)`,
    meta.status === 'partial' && meta.failedStep ? `failed at ${meta.failedStep}` : null,
    incomplete ? 'after-read failed' : null,
    `snapshot ${meta.snapshotHash.slice(0, 12)}`,
    ...(diff ? changedSummaryBits(diff) : []),
  ]
    .filter(Boolean)
    .join('; ')
  await requireConfigAudit(me, {
    action: 'REPLACE',
    summary,
    before: persistSummary(before),
    after: {
      ...(after ? persistSummary(after) : { afterReadFailed: true }),
      status: incomplete ? 'incomplete' : meta.status,
      failedStep: meta.failedStep ?? null,
      error: meta.error ?? null,
      afterReadError: meta.afterReadError ?? null,
      snapshotHash: meta.snapshotHash,
      changed: diff,
    },
  })
}

export async function auditSnapshotRecordCopy(
  me: MeUser,
  input: {
    kind: 'export' | 'import'
    entities: string[]
    counts?: Record<string, number>
    imported?: number
    confirmSensitive?: boolean
  },
): Promise<void> {
  const action = input.kind === 'export' ? 'REPLACE' : 'CREATE'
  const resourceKey =
    input.kind === 'export' ? 'snapshot:records:export' : 'snapshot:records:import'
  const entityList = input.entities.join(', ')
  const summary =
    input.kind === 'export'
      ? `Exported snapshot records for ${entityList || '(none)'}`
      : `Imported ${input.imported ?? 0} snapshot records for ${entityList || '(none)'}`
  await recordConfigAudit(me, {
    action,
    resourceType: 'other',
    resourceKey,
    summary,
    after: {
      entities: input.entities,
      counts: input.counts ?? null,
      imported: input.imported ?? null,
      confirmSensitive: Boolean(input.confirmSensitive),
    },
  })
}

export function emptySnapshotConfigSummary(): SnapshotConfigSummary {
  return {
    entities: [],
    roles: [],
    layoutCount: 0,
    reportCount: 0,
    dashboardCount: 0,
    docTemplateCount: 0,
    taskCount: 0,
    sectionHashes: emptySectionHashes(),
    rolePermissionHashes: {},
    automationHashes: {},
    fieldSensitivity: {},
  }
}
