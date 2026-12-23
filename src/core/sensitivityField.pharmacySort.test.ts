import { describe, expect, it } from 'vitest'
import { buildSensitivityCrossTable, sortPharmacyNames } from './sensitivityField'

describe('sortPharmacyNames', () => {
  it('sorts pharmacy names A–Z, ignoring case', () => {
    expect(
      sortPharmacyNames(['Vancomycin', 'amoxicillin', 'Gentamicin', 'Ciprofloxacin']),
    ).toEqual(['amoxicillin', 'Ciprofloxacin', 'Gentamicin', 'Vancomycin'])
  })
})

describe('buildSensitivityCrossTable', () => {
  it('orders pharmacy rows by name, not result entry order', () => {
    const table = buildSensitivityCrossTable({
      results: [
        { patogen: 'Escherichia coli', pharmacy: 'Amoxicillin', resistance: 'Sensitive' },
        { patogen: 'Escherichia coli', pharmacy: 'Gentamicin', resistance: 'Sensitive' },
        { patogen: 'Escherichia coli', pharmacy: 'Vancomycin', resistance: 'Resistant' },
        { patogen: 'Escherichia coli', pharmacy: 'Ciprofloxacin', resistance: 'Sensitive' },
        { patogen: 'Escherichia coli', pharmacy: 'Ceftriaxone', resistance: 'Resistant' },
      ],
      notes: [],
    })

    expect(table.pharmacies).toEqual([
      'Amoxicillin',
      'Ceftriaxone',
      'Ciprofloxacin',
      'Gentamicin',
      'Vancomycin',
    ])
    expect(table.pathogens).toEqual(['Escherichia coli'])
  })
})
