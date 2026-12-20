import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyProfilePreviewToUserRecord,
  clearProfilePreviewOverride,
  getProfilePreviewOverride,
  isProfilePreviewActive,
  setProfilePreviewDisplayLabel,
  setProfilePreviewOverride,
} from './profilePreview'

function installMemorySessionStorage(): void {
  const store = new Map<string, string>()
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        store.set(key, String(value))
      },
      removeItem: (key: string) => {
        store.delete(key)
      },
      clear: () => store.clear(),
    },
  })
}

describe('profilePreview', () => {
  beforeEach(() => {
    installMemorySessionStorage()
  })

  afterEach(() => {
    clearProfilePreviewOverride()
  })

  it('stores and clears the session override', () => {
    expect(getProfilePreviewOverride()).toBeUndefined()
    expect(isProfilePreviewActive()).toBe(false)

    setProfilePreviewOverride('profile-1')
    setProfilePreviewDisplayLabel('Nurse / Phlebotomist')
    expect(getProfilePreviewOverride()).toBe('profile-1')
    expect(isProfilePreviewActive()).toBe(true)

    clearProfilePreviewOverride()
    expect(getProfilePreviewOverride()).toBeUndefined()
    expect(isProfilePreviewActive()).toBe(false)
  })

  it('replaces users.profile on the record when override is set', () => {
    const base = {
      id: 'user-1',
      profile: 'original-profile',
      email: 'a@example.com',
    }
    expect(applyProfilePreviewToUserRecord(base)).toEqual(base)

    setProfilePreviewOverride('override-profile')
    expect(applyProfilePreviewToUserRecord(base)).toEqual({
      ...base,
      profile: 'override-profile',
    })
  })

  it('keeps a hydrated profile object when it already matches the override', () => {
    setProfilePreviewOverride('override-profile')
    const hydrated = {
      id: 'user-1',
      profile: {
        id: 'override-profile',
        equipment: ['eq-1'],
      },
    }
    expect(applyProfilePreviewToUserRecord(hydrated)).toBe(hydrated)
  })
})
