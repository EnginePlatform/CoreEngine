import { describe, expect, it } from 'vitest'
import { disambiguateFieldOptionLabels } from './fieldOptions'

describe('disambiguateFieldOptionLabels', () => {
  it('leaves unique labels unchanged', () => {
    expect(
      disambiguateFieldOptionLabels([
        { label: 'No hierarchy', value: '' },
        { label: 'Parent group', value: 'parent_group' },
      ]),
    ).toEqual([
      { label: 'No hierarchy', value: '' },
      { label: 'Parent group', value: 'parent_group' },
    ])
  })

  it('appends api names when labels collide', () => {
    expect(
      disambiguateFieldOptionLabels([
        { label: 'Parent group', value: 'parent_group' },
        { label: 'Parent group', value: 'parent' },
      ]),
    ).toEqual([
      { label: 'Parent group (parent_group)', value: 'parent_group' },
      { label: 'Parent group (parent)', value: 'parent' },
    ])
  })
})
