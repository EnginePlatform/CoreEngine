/**
 * Keep layout payloads in sync when Setup deletes a field or recreates the same
 * api_name as a non-M2O (e.g. M2O status → picklist status). Stale
 * `relatedCollection` otherwise makes grids treat picklist values as FKs.
 */
import { query } from '../db/pool.js'

const M2O_LAYOUT_COMPONENTS = new Set([
  'AutoComplete',
  'SelectDropdownM2O',
  'select-dropdown-m2o',
])

export type ScrubFieldRelationOptions = {
  /** When true, replace leftover M2O widgets with Select (picklist/scalar). */
  resetM2oComponent?: boolean
}

function fieldKeyMatches(node: Record<string, unknown>, fieldApiName: string): boolean {
  const field = typeof node.field === 'string' ? node.field.trim() : ''
  return field === fieldApiName
}

/**
 * Pure JSON walk: strip relation metadata for `fieldApiName` nodes.
 * Also walks nested DataTable columns on parent layouts.
 */
export function scrubFieldRelationFromLayoutPayload(
  payload: unknown,
  fieldApiName: string,
  options?: ScrubFieldRelationOptions,
): { next: unknown; changed: boolean } {
  const apiName = String(fieldApiName || '').trim()
  if (!apiName) return { next: payload, changed: false }

  const resetComponent = options?.resetM2oComponent === true

  const walk = (node: unknown): { next: unknown; changed: boolean } => {
    if (!node || typeof node !== 'object') return { next: node, changed: false }
    if (Array.isArray(node)) {
      let changed = false
      const next = node.map((item) => {
        const result = walk(item)
        changed = changed || result.changed
        return result.next
      })
      return { next, changed }
    }

    const obj = node as Record<string, unknown>
    let changed = false
    const next: Record<string, unknown> = {}
    const isTarget = fieldKeyMatches(obj, apiName)

    for (const [key, value] of Object.entries(obj)) {
      if (
        isTarget &&
        (key === 'relatedCollection' || key === 'related_collection')
      ) {
        const related = String(value ?? '').trim()
        if (related) {
          changed = true
          continue
        }
      }
      if (
        isTarget &&
        resetComponent &&
        key === 'component' &&
        M2O_LAYOUT_COMPONENTS.has(String(value || ''))
      ) {
        next[key] = 'Select'
        changed = true
        continue
      }
      const child = walk(value)
      changed = changed || child.changed
      next[key] = child.next
    }
    return { next, changed }
  }

  return walk(payload)
}

/**
 * Scrub every layout_settings payload that still points this field at an M2O
 * related collection (own entity forms + parent related-list DataTables).
 */
export async function scrubFieldRelationFromLayouts(
  entityApiName: string,
  fieldApiName: string,
  options?: ScrubFieldRelationOptions,
): Promise<number> {
  const entity = String(entityApiName || '').trim()
  const field = String(fieldApiName || '').trim()
  if (!entity || !field) return 0

  const layouts = await query<{ id: string; payload: unknown }>(
    `SELECT id::text AS id, payload
     FROM public.layout_settings
     WHERE payload::text ILIKE '%' || $1 || '%'`,
    [field],
  )

  let updated = 0
  for (const row of layouts) {
    const scrubbed = scrubFieldRelationFromLayoutPayload(
      row.payload,
      field,
      options,
    )
    if (!scrubbed.changed) continue
    await query(
      `UPDATE public.layout_settings
       SET payload = $2::jsonb, updated_at = now()
       WHERE id = $1::uuid`,
      [row.id, JSON.stringify(scrubbed.next)],
    )
    updated += 1
  }
  return updated
}
