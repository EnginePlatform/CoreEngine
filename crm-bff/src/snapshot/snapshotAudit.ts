import { query } from '../db/pool.js'
import type { MeUser } from '../adapters/usersAdapter.js'
import { recordConfigAudit } from '../audit/configAuditService.js'

export type SnapshotConfigSummary = {
  entities: string[]
  roles: Array<{ name: string; isAdmin: boolean }>
  layoutCount: number
  reportCount: number
  dashboardCount: number
  docTemplateCount: number
  taskCount: number
}

function names(rows: Array<{ api_name?: string; name?: string }>, key: 'api_name' | 'name'): string[] {
  return rows
    .map((row) => String(row[key] ?? '').trim())
    .filter(Boolean)
}

async function countOrZero(sql: string): Promise<number> {
  try {
    const rows = await query<{ count: string }>(sql)
    return Number(rows[0]?.count || 0)
  } catch {
    return 0
  }
}

/** Compact live config inventory for snapshot apply audits. */
export async function readSnapshotConfigSummary(): Promise<SnapshotConfigSummary> {
  const [entities, roles, layoutCount, reportCount, dashboardCount, docTemplateCount, taskCount] =
    await Promise.all([
      query<{ api_name: string }>(
        `SELECT api_name FROM public.entities
         WHERE deleted_at IS NULL
         ORDER BY api_name`,
      ).catch(() => []),
      query<{ name: string; is_admin: boolean }>(
        `SELECT name, COALESCE(is_admin, false) AS is_admin
         FROM public.app_roles
         ORDER BY name`,
      ).catch(() => []),
      countOrZero(`SELECT count(*)::text AS count FROM public.layout_settings`),
      countOrZero(
        `SELECT count(*)::text AS count FROM public.layout_settings WHERE group_key = 'report'`,
      ),
      countOrZero(`SELECT count(*)::text AS count FROM public.app_dashboards`),
      countOrZero(`SELECT count(*)::text AS count FROM crm_schema.doc_template`),
      countOrZero(`SELECT count(*)::text AS count FROM public.app_scheduled_tasks`),
    ])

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

export async function auditSnapshotApply(
  me: MeUser,
  before: SnapshotConfigSummary,
  after: SnapshotConfigSummary,
): Promise<void> {
  const promoted = promotedAdminRoleNames(before, after)
  const summary = [
    `Applied config snapshot (${after.entities.length} entities, ${after.roles.length} roles)`,
    promoted.length ? `promoted admin: ${promoted.join(', ')}` : null,
  ]
    .filter(Boolean)
    .join('; ')
  await recordConfigAudit(me, {
    action: 'REPLACE',
    resourceType: 'other',
    resourceKey: 'snapshot:apply',
    summary,
    before: before as unknown as Record<string, unknown>,
    after: {
      ...after,
      promotedAdminRoles: promoted,
    } as unknown as Record<string, unknown>,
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
