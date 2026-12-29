import { describe, expect, it } from 'vitest'
import { fieldRelatedRecordRoute } from './compactRecordRoutes'

describe('fieldRelatedRecordRoute', () => {
  it('does not build a record-details route for a blank lookup id', () => {
    expect(
      fieldRelatedRecordRoute(
        { relatedCollection: 'test_parameter_reference_version' },
        '',
      ),
    ).toEqual({ name: 'home' })
  })

  it('builds a record-details route for a real lookup id', () => {
    expect(
      fieldRelatedRecordRoute(
        { relatedCollection: 'test_parameter_reference_version' },
        'abc',
      ),
    ).toEqual({
      name: 'record-details',
      params: {
        collection: 'test_parameter_reference_version',
        id: 'abc',
      },
    })
  })
})
