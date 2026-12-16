/**
 * Activate pending Item Price `new_price` → `price` for Price Groups whose
 * `new_price_activation_date` equals today (task timezone). Exact day match
 * avoids re-applying on later days; already-equal prices are skipped.
 */
import {
  findManyRecords,
  SYSTEM_RECORD_ACCESS,
  updateRecord,
} from '../adapters/records/index.js'
import { readRecordField } from '../adapters/records/relations.js'
import { loadEntityMeta } from '../schema/entityMeta.js'
import { zonedYmd } from './cron.js'

export interface ActivateNewPricesFieldMap {
  activationDate: string
  price: string
  newPrice: string
  itemPriceGroup: string
}

export interface ActivateNewPricesParams {
  priceGroupCollection: string
  itemPriceCollection: string
  fields: ActivateNewPricesFieldMap
  /** When true, only process groups with is_active = true (if the field exists). */
  activeGroupsOnly: boolean
}

const DEFAULT_FIELDS: ActivateNewPricesFieldMap = {
  activationDate: 'new_price_activation_date',
  price: 'price',
  newPrice: 'new_price',
  itemPriceGroup: 'price_group',
}

function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

function stringParam(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim()
  return fallback
}

export function todayIso(timeZone: string, now = new Date()): string {
  const { year, month, day } = zonedYmd(now, timeZone)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${year}-${pad(month)}-${pad(day)}`
}

/**
 * Normalize DATE / timestamptz / Date to YYYY-MM-DD for comparison.
 * node-pg maps Postgres DATE to a JS Date at local midnight; use local
 * calendar parts (not toISOString) so Europe/Rome does not shift to yesterday.
 */
export function asDateIso(value: unknown): string | null {
  if (value == null || value === '') return null
  const pad = (n: number) => String(n).padStart(2, '0')
  if (typeof value === 'string') {
    const trimmed = value.trim()
    // Bare / leading calendar date — trust the YYYY-MM-DD prefix.
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
    if (/^\d{4}-\d{2}-\d{2}[T\s]/.test(trimmed) && !/[zZ]|[+-]\d{2}:\d{2}$/.test(trimmed)) {
      return trimmed.slice(0, 10)
    }
    const parsed = new Date(trimmed)
    if (Number.isNaN(parsed.getTime())) return null
    return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}`
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
  }
  return null
}

export function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return null
}

export function resolveActivateNewPricesParams(
  params: Record<string, unknown>,
): ActivateNewPricesParams {
  const fieldsIn = asObject(params.fields)
  return {
    priceGroupCollection: stringParam(params.priceGroupCollection, 'price_group'),
    itemPriceCollection: stringParam(params.itemPriceCollection, 'item_price'),
    activeGroupsOnly: params.activeGroupsOnly !== false,
    fields: {
      activationDate: stringParam(fieldsIn.activationDate, DEFAULT_FIELDS.activationDate),
      price: stringParam(fieldsIn.price, DEFAULT_FIELDS.price),
      newPrice: stringParam(fieldsIn.newPrice, DEFAULT_FIELDS.newPrice),
      itemPriceGroup: stringParam(fieldsIn.itemPriceGroup, DEFAULT_FIELDS.itemPriceGroup),
    },
  }
}

export async function activateNewPrices(
  params: Record<string, unknown>,
  timeZone: string,
): Promise<Record<string, unknown>> {
  const resolved = resolveActivateNewPricesParams(params)
  const today = todayIso(timeZone)
  const f = resolved.fields

  const [priceGroupMeta, itemPriceMeta] = await Promise.all([
    loadEntityMeta(resolved.priceGroupCollection),
    loadEntityMeta(resolved.itemPriceCollection),
  ])

  if (!priceGroupMeta || !itemPriceMeta) {
    return {
      today,
      skipped: true,
      reason: 'missing_entities',
      priceGroup: Boolean(priceGroupMeta),
      itemPrice: Boolean(itemPriceMeta),
      groupsDue: 0,
      updated: 0,
      skippedRows: 0,
      groupsProcessed: 0,
    }
  }

  const groupFilter: Record<string, unknown> = {
    _and: [
      { [f.activationDate]: { _nnull: true } },
      { [f.activationDate]: { _eq: today } },
    ],
  }
  const groupFields = ['id', f.activationDate]
  if (resolved.activeGroupsOnly) {
    ;(groupFilter._and as Record<string, unknown>[]).push({
      is_active: { _eq: true },
    })
    groupFields.push('is_active')
  }

  let dueGroups: Array<Record<string, unknown>> = []
  try {
    const listed = await findManyRecords(resolved.priceGroupCollection, {
      filter: groupFilter,
      fields: groupFields,
      limit: -1,
      access: SYSTEM_RECORD_ACCESS,
    })
    dueGroups = listed.nodes
  } catch (error) {
    // Retry without is_active when the column is missing on older DBs.
    if (!resolved.activeGroupsOnly) throw error
    const listed = await findManyRecords(resolved.priceGroupCollection, {
      filter: {
        _and: [
          { [f.activationDate]: { _nnull: true } },
          { [f.activationDate]: { _eq: today } },
        ],
      },
      fields: ['id', f.activationDate],
      limit: -1,
      access: SYSTEM_RECORD_ACCESS,
    })
    dueGroups = listed.nodes
  }

  // Defensive: exact calendar day in case the store returns timestamptz.
  const groups = dueGroups.filter((row) => {
    const iso = asDateIso(readRecordField(row, f.activationDate))
    return iso != null && iso === today
  })

  let updated = 0
  let skippedRows = 0
  let groupsProcessed = 0

  for (const group of groups) {
    const groupId = group.id == null ? '' : String(group.id)
    if (!groupId) continue

    const { nodes: prices } = await findManyRecords(resolved.itemPriceCollection, {
      filter: { [f.itemPriceGroup]: { _eq: groupId } },
      fields: ['id', f.price, f.newPrice, f.itemPriceGroup],
      limit: -1,
      access: SYSTEM_RECORD_ACCESS,
    })

    for (const row of prices) {
      const id = row.id == null ? '' : String(row.id)
      if (!id) {
        skippedRows += 1
        continue
      }
      const next = asFiniteNumber(readRecordField(row, f.newPrice))
      if (next == null) {
        skippedRows += 1
        continue
      }
      const current = asFiniteNumber(readRecordField(row, f.price))
      if (current != null && Math.abs(current - next) < 1e-9) {
        skippedRows += 1
        continue
      }
      await updateRecord(
        resolved.itemPriceCollection,
        id,
        { [f.price]: next },
        ['id', f.price],
        { access: SYSTEM_RECORD_ACCESS },
      )
      updated += 1
    }

    groupsProcessed += 1
  }

  return {
    today,
    skipped: false,
    groupsDue: groups.length,
    updated,
    skippedRows,
    groupsProcessed,
  }
}
