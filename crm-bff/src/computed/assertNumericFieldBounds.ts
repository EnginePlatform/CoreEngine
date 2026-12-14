/**
 * Enforce registry options.min / options.max on INTEGER / FLOAT writes.
 * Legacy fields without bounds remain unrestricted.
 */
import { loadEntityFieldMeta } from './fieldMeta.js'

function parseBound(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null
  const n = typeof raw === 'number' ? raw : Number(raw)
  return Number.isFinite(n) ? n : null
}

export function readNumericBounds(
  options: Record<string, unknown> | null | undefined,
): { min: number | null; max: number | null } {
  const opts =
    options && typeof options === 'object' && !Array.isArray(options)
      ? options
      : {}
  return {
    min: parseBound(opts.min ?? opts.minimum ?? opts.minValue),
    max: parseBound(opts.max ?? opts.maximum ?? opts.maxValue),
  }
}

export function assertValueWithinNumericBounds(
  fieldApiName: string,
  value: unknown,
  min: number | null,
  max: number | null,
): void {
  if (value == null || value === '') return
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return
  if (min != null && n < min) {
    throw new Error(
      `Field "${fieldApiName}" is below minimum ${min} (got ${n})`,
    )
  }
  if (max != null && n > max) {
    throw new Error(
      `Field "${fieldApiName}" exceeds maximum ${max} (got ${n})`,
    )
  }
}

function isNumericFieldType(fieldType: string): boolean {
  const upper = String(fieldType || '').toUpperCase()
  return upper === 'INTEGER' || upper === 'FLOAT' || upper === 'BIGINTEGER'
}

export async function assertNumericFieldBounds(
  entityApiName: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const fields = await loadEntityFieldMeta(entityApiName)
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(patch, field.apiName)) continue
    if (!isNumericFieldType(field.fieldType)) continue
    const { min, max } = readNumericBounds(field.options)
    if (min == null && max == null) continue
    assertValueWithinNumericBounds(field.apiName, patch[field.apiName], min, max)
  }
}
