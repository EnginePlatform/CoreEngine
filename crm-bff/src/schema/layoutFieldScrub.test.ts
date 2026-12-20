import { describe, expect, it } from 'vitest'
import { scrubFieldRelationFromLayoutPayload } from './layoutFieldScrub.js'

describe('scrubFieldRelationFromLayoutPayload', () => {
  it('strips relatedCollection on matching field nodes including nested DataTable', () => {
    const payload = {
      sections: [
        {
          groups: [
            {
              fields: [
                {
                  field: 'status',
                  component: 'AutoComplete',
                  relatedCollection: 'test_status',
                },
                {
                  field: 'item',
                  relatedCollection: 'work_order_item',
                },
              ],
            },
          ],
        },
      ],
      extra: {
        dataTable: {
          columns: [
            {
              field: 'status',
              header: 'Status',
              relatedCollection: 'test_status',
              component: 'AutoComplete',
            },
          ],
        },
      },
    }

    const { next, changed } = scrubFieldRelationFromLayoutPayload(
      payload,
      'status',
      { resetM2oComponent: true },
    )
    expect(changed).toBe(true)
    expect(next).toEqual({
      sections: [
        {
          groups: [
            {
              fields: [
                { field: 'status', component: 'Select' },
                {
                  field: 'item',
                  relatedCollection: 'work_order_item',
                },
              ],
            },
          ],
        },
      ],
      extra: {
        dataTable: {
          columns: [
            { field: 'status', header: 'Status', component: 'Select' },
          ],
        },
      },
    })
  })

  it('is a no-op when field has no relation metadata', () => {
    const payload = { fields: [{ field: 'status', component: 'Select' }] }
    const { next, changed } = scrubFieldRelationFromLayoutPayload(
      payload,
      'status',
      { resetM2oComponent: true },
    )
    expect(changed).toBe(false)
    expect(next).toEqual(payload)
  })
})
