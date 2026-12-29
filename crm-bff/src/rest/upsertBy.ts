/**
 * REST upsert `by=` keys: one unique field, `id`, or a composite unique group
 * (`item,parameter`).
 */

export function parseUpsertByFields(raw: string | null | undefined): string[] {
  if (raw == null) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of String(raw).split(',')) {
    const field = part.trim()
    if (!field || seen.has(field)) continue
    seen.add(field)
    out.push(field)
  }
  return out
}

export function uniqueGroupMatchesFields(
  groupFields: string[],
  byFields: string[],
): boolean {
  if (!groupFields.length || groupFields.length !== byFields.length) return false
  const want = new Set(byFields)
  return groupFields.every((field) => want.has(field))
}

export function upsertLookupValue(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'object' && value && 'id' in value) {
    const id = (value as { id?: unknown }).id
    return id == null ? '' : String(id).trim()
  }
  return String(value).trim()
}
