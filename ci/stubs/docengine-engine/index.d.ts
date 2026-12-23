export function resolveSchemaDefaultValue(
  schema?: unknown,
  options?: unknown,
): unknown

export function isFieldMappingSpec(value: unknown): boolean
export function normalizeFieldMappingSpec(input?: unknown): {
  rules?: unknown[]
  expression?: string
  [key: string]: unknown
}
export function parseMappingResultToRules(...args: unknown[]): unknown[]
export function applyFieldMapping(...args: unknown[]): {
  fieldsExport?: Record<string, unknown>
  [key: string]: unknown
}
