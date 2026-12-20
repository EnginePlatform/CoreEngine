/**
 * Admin Profile override for `$CURRENT_USER.profile.*` child-lookup filters.
 * Session-only (like a preview switch) — does not rewrite app_users.profile.
 * Independent of View as role / Location.
 */

export const PROFILE_PREVIEW_STORAGE_KEY = 'crm_profile_preview'
export const PROFILE_PREVIEW_LABEL_STORAGE_KEY = 'crm_profile_preview_label'

/** `undefined` = off (use the session user's Profile). */
export function getProfilePreviewOverride(): string | undefined {
  if (typeof sessionStorage === 'undefined') return undefined
  const raw = sessionStorage.getItem(PROFILE_PREVIEW_STORAGE_KEY)
  if (raw === null) return undefined
  const trimmed = raw.trim()
  return trimmed || undefined
}

export function setProfilePreviewOverride(profileId: string): void {
  if (typeof sessionStorage === 'undefined') return
  sessionStorage.setItem(PROFILE_PREVIEW_STORAGE_KEY, profileId.trim())
}

export function clearProfilePreviewOverride(): void {
  if (typeof sessionStorage === 'undefined') return
  sessionStorage.removeItem(PROFILE_PREVIEW_STORAGE_KEY)
  sessionStorage.removeItem(PROFILE_PREVIEW_LABEL_STORAGE_KEY)
}

export function isProfilePreviewActive(): boolean {
  return Boolean(getProfilePreviewOverride())
}

export function setProfilePreviewDisplayLabel(label: string): void {
  if (typeof sessionStorage === 'undefined') return
  if (!label.trim()) {
    sessionStorage.removeItem(PROFILE_PREVIEW_LABEL_STORAGE_KEY)
    return
  }
  sessionStorage.setItem(PROFILE_PREVIEW_LABEL_STORAGE_KEY, label.trim())
}

export function getProfilePreviewDisplayLabel(): string {
  if (typeof sessionStorage === 'undefined') return ''
  return sessionStorage.getItem(PROFILE_PREVIEW_LABEL_STORAGE_KEY) ?? ''
}

/**
 * Force `users.profile` to the override id so nested enrichment / M2M flatten
 * (e.g. profile.equipment) reload from the chosen Profile.
 * When the hydrated profile object already matches the override, keep it so
 * nested M2M (equipment) is not wiped back to a bare UUID.
 */
export function applyProfilePreviewToUserRecord(
  record: Record<string, unknown>,
): Record<string, unknown> {
  const overrideId = getProfilePreviewOverride()
  if (!overrideId) return record
  const current = record.profile
  if (current && typeof current === 'object' && !Array.isArray(current)) {
    const nested = current as Record<string, unknown>
    const nestedId = nested.id
    if (
      (typeof nestedId === 'string' || typeof nestedId === 'number') &&
      String(nestedId) === overrideId
    ) {
      return record
    }
  }
  if (typeof current === 'string' && current === overrideId) return record
  return { ...record, profile: overrideId }
}
