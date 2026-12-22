import { describe, expect, it } from 'vitest'
import {
  isRegistryDefaultFieldLabel,
  resolveLayoutFieldLabel,
} from './translation'

const nameField = {
  collection: 'test',
  field: 'name',
  meta: {
    translations: [{ language: 'en-US', translation: 'Name' }],
  },
}

describe('isRegistryDefaultFieldLabel', () => {
  it('treats registry translations and humanized keys as defaults', () => {
    expect(isRegistryDefaultFieldLabel(nameField, 'Name')).toBe(true)
    expect(isRegistryDefaultFieldLabel(nameField, 'name')).toBe(true)
    expect(isRegistryDefaultFieldLabel(nameField, '')).toBe(true)
  })

  it('treats a layout rename as a custom label', () => {
    expect(isRegistryDefaultFieldLabel(nameField, 'Number')).toBe(false)
  })
})

describe('resolveLayoutFieldLabel', () => {
  it('keeps a custom layout label instead of the registry translation', async () => {
    await expect(resolveLayoutFieldLabel(nameField, 'Number')).resolves.toBe('Number')
  })

  it('still translates default layout labels from field metadata', async () => {
    await expect(resolveLayoutFieldLabel(nameField, 'Name')).resolves.toBe('Name')
  })
})
