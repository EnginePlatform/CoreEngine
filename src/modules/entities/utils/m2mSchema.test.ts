import { describe, expect, it } from 'vitest'
import { formatM2MDisplayValue, m2mValueToOptions } from './m2mSchema'

const junctionRows = [
  {
    id: 'j1',
    test_id: {
      id: 't1',
      name: '0018',
      code: 'CC-ALT',
    },
  },
]

describe('formatM2MDisplayValue', () => {
  it('uses the related display template instead of auto-number name', () => {
    expect(
      formatM2MDisplayValue(junctionRows, 'test_id', '{{code}}'),
    ).toBe('CC-ALT')
  })

  it('skips auto-number name and falls back to code', () => {
    expect(formatM2MDisplayValue(junctionRows, 'test_id')).toBe('CC-ALT')
  })

  it('labels nested related rows that have no junction id', () => {
    expect(
      formatM2MDisplayValue(
        [
          { test_id: { id: 't1', name: '0018', code: 'CC-ALB' } },
          { test_id: { id: 't2', name: '0019', code: 'CC-ALT' } },
          { test_id: { id: 't3', name: '0020', code: 'CC-ALP' } },
        ],
        'test_id',
        '{{code}}',
      ),
    ).toBe('CC-ALB, CC-ALT, CC-ALP')
  })
})

describe('m2mValueToOptions', () => {
  it('labels junction rows with the display template', () => {
    expect(m2mValueToOptions(junctionRows, 'test_id', '{{code}}')).toEqual([
      { label: 'CC-ALT', value: 't1' },
    ])
  })
})
