import { describe, expect, it } from 'vitest'
import { fkIdFromValue, normalizeEmptyM2OFields } from './relations.js'

describe('empty lookup normalization', () => {
  it('treats blank FK strings as null', () => {
    expect(fkIdFromValue('')).toBeNull()
    expect(fkIdFromValue('   ')).toBeNull()
    expect(fkIdFromValue({ id: '' })).toBeNull()
  })

  it('rewrites blank M2O fields to null and leaves real ids', () => {
    expect(
      normalizeEmptyM2OFields(
        {
          reference: '',
          reference_version: '  ',
          worklist: 'd4969b3c-2217-4d89-8df5-d67ba432dc95',
          name: '',
        },
        [
          { fieldApiName: 'reference' },
          { fieldApiName: 'reference_version' },
          { fieldApiName: 'worklist' },
        ],
      ),
    ).toEqual({
      reference: null,
      reference_version: null,
      worklist: 'd4969b3c-2217-4d89-8df5-d67ba432dc95',
      name: '',
    })
  })
})
