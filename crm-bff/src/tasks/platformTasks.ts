/**
 * Idempotent seed for platform-standard scheduled tasks.
 * Safe to call on every BFF start — INSERT … ON CONFLICT (key) DO NOTHING.
 */
import { randomUUID } from 'node:crypto'
import { query } from '../db/pool.js'
import { isMissingTasksTable } from './taskService.js'

const DAILY_SCHEDULE = (hour: number) => ({
  rules: [
    {
      interval: 'days',
      every: 1,
      minute: 0,
      hour,
      weekdays: [1],
      dayOfMonth: 1,
      cron: '',
    },
  ],
})

/**
 * Ensure platform-standard scheduled tasks exist (disabled by default —
 * admins opt in via Setup → Tasks). Safe on every BFF start.
 */
export async function ensurePlatformScheduledTasks(): Promise<void> {
  try {
    await query(
      `INSERT INTO public.app_scheduled_tasks (
         id, key, name, job_type, cron, schedule, timezone, enabled, params, description, next_run_at
       ) VALUES (
         $1::uuid,
         'purge_archived_records',
         'Hard delete old Recycle Bin records',
         'purge_archived_records',
         '0 3 * * *',
         $2::jsonb,
         'UTC',
         false,
         $3::jsonb,
         'Permanently delete Recycle Bin (soft-deleted) records older than the retention window (date_updated).',
         NULL
       )
       ON CONFLICT (key) DO NOTHING`,
      [
        randomUUID(),
        JSON.stringify(DAILY_SCHEDULE(3)),
        JSON.stringify({ retentionDays: 90, limitPerEntity: 500 }),
      ],
    )

    await query(
      `INSERT INTO public.app_scheduled_tasks (
         id, key, name, job_type, cron, schedule, timezone, enabled, params, description, next_run_at
       ) VALUES (
         $1::uuid,
         'activate_new_prices',
         'Activate new item prices',
         'activate_new_prices',
         '0 1 * * *',
         $2::jsonb,
         'UTC',
         false,
         $3::jsonb,
         'Copy item_price.new_price → price for price groups whose new_price_activation_date equals today (date is left unchanged).',
         NULL
       )
       ON CONFLICT (key) DO NOTHING`,
      [
        randomUUID(),
        JSON.stringify(DAILY_SCHEDULE(1)),
        JSON.stringify({ activeGroupsOnly: true }),
      ],
    )
  } catch (error) {
    if (isMissingTasksTable(error)) return
    throw error
  }
}
