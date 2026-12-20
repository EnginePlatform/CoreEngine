/**
 * True when an automation set-field value is a token or {{ template }},
 * not a literal lookup id / picklist key.
 */
export function isAutomationExpressionValue(raw: unknown): boolean {
  const value = String(raw ?? '').trim()
  if (!value) return false
  if (value === '$NOW' || value === '$NULL') return true
  if (value === '$CURRENT_USER' || value.startsWith('$CURRENT_USER.')) return true
  return value.includes('{{')
}
