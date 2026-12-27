import { describe, expect, it } from 'vitest'
import {
  buildListFlowFilters,
  buildListFlowParameters,
} from './listFlowAction'

describe('list flow filter parameters', () => {
  const conditions = [
    {
      id: 'flt_equipment',
      field: 'equipment_set',
      label: 'Equipment',
      operator: '_eq',
      value: { id: 'e65811d6-0945-4c25-9ce9-c48053baafca' },
      relatedList: {
        collection: 'equipment_test',
        parentField: 'test_id',
        relatedField: 'test',
        linkKind: 'shared',
      },
    },
    {
      id: 'flt_test',
      field: 'test',
      label: 'Test',
      operator: '_eq',
      value: '6caa981b-e530-4e5c-9c9a-5523b4fd3d09',
      relatedList: {
        collection: 'equipment_test',
        parentField: 'test_id',
        relatedField: 'test',
        linkKind: 'shared',
      },
    },
    {
      id: 'flt_status',
      field: 'test_status_id',
      operator: '_eq',
      value: '8c6e7e6b-06f0-4661-b730-3bf658e078f3',
    },
    {
      id: 'flt_empty',
      field: 'note',
      operator: '_contains',
      value: '',
    },
  ]

  it('sends selected Equipment and Test as parameters', () => {
    expect(buildListFlowParameters(conditions)).toEqual({
      equipment_set: 'e65811d6-0945-4c25-9ce9-c48053baafca',
      test: '6caa981b-e530-4e5c-9c9a-5523b4fd3d09',
      test_status_id: '8c6e7e6b-06f0-4661-b730-3bf658e078f3',
    })
  })

  it('keeps related-list filter metadata for Equipment and Test', () => {
    expect(buildListFlowFilters(conditions)).toEqual([
      {
        id: 'flt_equipment',
        field: 'equipment_set',
        label: 'Equipment',
        operator: '_eq',
        value: 'e65811d6-0945-4c25-9ce9-c48053baafca',
        relatedList: {
          collection: 'equipment_test',
          parentField: 'test_id',
          relatedField: 'test',
          linkKind: 'shared',
        },
      },
      {
        id: 'flt_test',
        field: 'test',
        label: 'Test',
        operator: '_eq',
        value: '6caa981b-e530-4e5c-9c9a-5523b4fd3d09',
        relatedList: {
          collection: 'equipment_test',
          parentField: 'test_id',
          relatedField: 'test',
          linkKind: 'shared',
        },
      },
      {
        id: 'flt_status',
        field: 'test_status_id',
        label: undefined,
        operator: '_eq',
        value: '8c6e7e6b-06f0-4661-b730-3bf658e078f3',
      },
    ])
  })
})
