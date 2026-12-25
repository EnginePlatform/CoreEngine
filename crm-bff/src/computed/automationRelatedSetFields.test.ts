import { describe, expect, it } from 'vitest'
import {
  looksLikeRecordId,
  mergeRelatedWrites,
  parseRelatedSetFieldPath,
  relationRecordId,
} from './automationRelatedSetFields.js'

describe('automation related setFields', () => {
  it('parses one-hop related paths', () => {
    expect(parseRelatedSetFieldPath('item.test_status_id')).toEqual({
      root: 'item',
      leaf: 'test_status_id',
    })
    expect(parseRelatedSetFieldPath('is_delivered')).toBeNull()
    expect(parseRelatedSetFieldPath('item.work_order_id.patient')).toBeNull()
  })

  it('reads related record ids from scalars and objects', () => {
    expect(relationRecordId('woi-1')).toBe('woi-1')
    expect(relationRecordId({ id: 'woi-2' })).toBe('woi-2')
    expect(relationRecordId(null)).toBeNull()
  })

  it('detects UUID lookup values', () => {
    expect(looksLikeRecordId('7a4ca04b-f94b-4136-a66b-06c562b908d2')).toBe(true)
    expect(looksLikeRecordId('Delivered')).toBe(false)
  })

  it('merges related writes for the same record', () => {
    expect(
      mergeRelatedWrites([
        {
          relatedEntity: 'work_order_item',
          relatedId: 'woi-1',
          patch: { test_status_id: 'st-1' },
        },
        {
          relatedEntity: 'work_order_item',
          relatedId: 'woi-1',
          patch: { location_id: 'loc-1' },
        },
      ]),
    ).toEqual([
      {
        relatedEntity: 'work_order_item',
        relatedId: 'woi-1',
        patch: { test_status_id: 'st-1', location_id: 'loc-1' },
      },
    ])
  })
})
