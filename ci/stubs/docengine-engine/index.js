/** CI-only stub for @docengine/engine (transitive of pdf-renderer). */

export function resolveSchemaDefaultValue() {
  return ''
}

export function isFieldMappingSpec(value) {
  return Boolean(value && typeof value === 'object' && Array.isArray(value.rules))
}

export function normalizeFieldMappingSpec(input) {
  return input ?? { rules: [], expression: '' }
}

export function parseMappingResultToRules() {
  return []
}

export function applyFieldMapping(payload) {
  return {
    fieldsExport: { kind: 'field', values: payload ?? {}, sections: {} },
  }
}
