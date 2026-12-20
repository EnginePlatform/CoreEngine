import { query } from '../db/pool.js'
import {
  entityHasLocationField,
  entityIsLocationScoped,
} from '../services/rowLevelSecurity.js'
import {
  formatAutoNumber,
  readAutoNumberOptions,
} from './autoNumberFormat.js'
import {
  clearComputedFieldMetaCache,
  loadEntityFieldMeta,
} from './fieldMeta.js'

export interface AutoNumberFieldMeta {
  fieldId: string
  apiName: string
  displayFormat: string
  startingNumber: number
}

export type ApplyAutoNumberOptions = {
  /** Record location_id for per-location counters / {LOC}. */
  locationId?: string | null
  createdAt?: Date
}

export async function loadAutoNumberFields(
  entityApiName: string,
): Promise<AutoNumberFieldMeta[]> {
  const fields = await loadEntityFieldMeta(entityApiName)
  const out: AutoNumberFieldMeta[] = []
  for (const field of fields) {
    const cfg = readAutoNumberOptions(field.options)
    if (!cfg.enabled) continue
    out.push({
      fieldId: field.id,
      apiName: field.apiName,
      displayFormat: cfg.displayFormat,
      startingNumber: cfg.startingNumber,
    })
  }
  return out
}

function normalizeCounterLocationId(
  locationId: string | null | undefined,
): string | null {
  const id = typeof locationId === 'string' ? locationId.trim() : ''
  return id || null
}

/** Ensure counter row exists; bump next_value if startingNumber is higher. */
export async function ensureAutoNumberCounter(
  fieldId: string,
  startingNumber: number,
  locationId?: string | null,
): Promise<void> {
  const start = Math.max(0, Math.trunc(startingNumber))
  const loc = normalizeCounterLocationId(locationId)
  await query(
    `INSERT INTO public.field_auto_number_counters (field_id, location_id, next_value)
     VALUES ($1::uuid, $2::uuid, $3)
     ON CONFLICT (field_id, location_id) DO UPDATE SET
       next_value = GREATEST(
         public.field_auto_number_counters.next_value,
         EXCLUDED.next_value
       ),
       updated_at = now()`,
    [fieldId, loc, start],
  )
}

async function allocateNextNumber(
  fieldId: string,
  startingNumber: number,
  locationId?: string | null,
): Promise<number> {
  const loc = normalizeCounterLocationId(locationId)
  await ensureAutoNumberCounter(fieldId, startingNumber, loc)
  const rows = await query<{ allocated: string }>(
    `UPDATE public.field_auto_number_counters
     SET next_value = next_value + 1,
         updated_at = now()
     WHERE field_id = $1::uuid
       AND location_id IS NOT DISTINCT FROM $2::uuid
     RETURNING (next_value - 1)::text AS allocated`,
    [fieldId, loc],
  )
  const allocated = Number(rows[0]?.allocated)
  if (!Number.isFinite(allocated)) {
    throw new Error(`Failed to allocate auto number for field ${fieldId}`)
  }
  return Math.trunc(allocated)
}

async function loadLocationCode(
  locationId: string | null,
): Promise<string> {
  if (!locationId) return ''
  const rows = await query<{ code: string | null }>(
    `SELECT code FROM public.app_locations WHERE id = $1::uuid LIMIT 1`,
    [locationId],
  )
  return String(rows[0]?.code ?? '').trim()
}

/**
 * Fields that stay auto-numbered on create but may be renamed on update
 * (DocEngine templates need human-editable names).
 * Keys are lowercased `entity:field`.
 */
const EDITABLE_AUTONUMBER_FIELDS = new Set(['doc_template:name'])

function isEditableAutoNumberField(
  entityApiName: string,
  fieldApiName: string,
): boolean {
  return EDITABLE_AUTONUMBER_FIELDS.has(
    `${entityApiName}:${fieldApiName}`.toLowerCase(),
  )
}

/** Remove client-supplied auto-number values — server owns persistence. */
export async function stripAutoNumberWrites(
  entityApiName: string,
  patch: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const fields = await loadAutoNumberFields(entityApiName)
  if (!fields.length) return { ...patch }
  const next = { ...patch }
  for (const field of fields) {
    // Keep an explicit rename when the client sent a non-empty value.
    if (
      isEditableAutoNumberField(entityApiName, field.apiName) &&
      next[field.apiName] != null &&
      String(next[field.apiName]).trim() !== ''
    ) {
      continue
    }
    delete next[field.apiName]
  }
  return next
}

/**
 * Assign Auto Number values on create. Non-editable fields always allocate
 * (system Name cannot keep a seed/import string). Editable exceptions such as
 * `doc_template:name` keep a non-empty client value.
 *
 * When the entity is location-scoped (Share between locations Off), the
 * sequence is per `locationId`. With Share On the sequence is global; `{LOC}`
 * still resolves from the stamped location when present.
 */
export async function applyAutoNumbersOnCreate(
  entityApiName: string,
  patch: Record<string, unknown>,
  createdAtOrOptions: Date | ApplyAutoNumberOptions = new Date(),
  maybeOptions?: ApplyAutoNumberOptions,
): Promise<Record<string, unknown>> {
  const options: ApplyAutoNumberOptions =
    createdAtOrOptions instanceof Date
      ? { ...(maybeOptions ?? {}), createdAt: createdAtOrOptions }
      : createdAtOrOptions
  const createdAt = options.createdAt ?? new Date()

  const fields = await loadAutoNumberFields(entityApiName)
  if (!fields.length) return { ...patch }

  const locationScoped = await entityIsLocationScoped(entityApiName)
  const stampedLocationId = normalizeCounterLocationId(options.locationId)
  const counterLocationId = locationScoped ? stampedLocationId : null
  const locationCode = await loadLocationCode(
    (await entityHasLocationField(entityApiName)) ? stampedLocationId : null,
  )

  const next = { ...patch }
  for (const field of fields) {
    const existing = next[field.apiName]
    // Only editable Auto Number fields (e.g. doc_template:name) may keep a
    // client-supplied value. System Name must always allocate — otherwise
    // seed/import payloads that set name=description stick forever.
    if (
      isEditableAutoNumberField(entityApiName, field.apiName) &&
      existing != null &&
      String(existing).trim() !== ''
    ) {
      continue
    }
    const sequence = await allocateNextNumber(
      field.fieldId,
      field.startingNumber,
      counterLocationId,
    )
    next[field.apiName] = formatAutoNumber(
      field.displayFormat,
      sequence,
      createdAt,
      { locationCode },
    )
  }
  return next
}

export async function syncAutoNumberCounterFromOptions(
  fieldId: string,
  options: Record<string, unknown> | null | undefined,
): Promise<void> {
  const cfg = readAutoNumberOptions(
    options && typeof options === 'object' && !Array.isArray(options)
      ? options
      : {},
  )
  if (!cfg.enabled) return
  // Seed the global (NULL location) counter from Starting Number.
  await ensureAutoNumberCounter(fieldId, cfg.startingNumber, null)
  clearComputedFieldMetaCache()
}
