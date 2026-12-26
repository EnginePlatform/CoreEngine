import { describe, expect, it } from 'vitest'
import {
  buildListFilter,
  coerceBooleanFilterValue,
  filterConditionComponentProps,
  isApplicableFilterCondition,
  isEmptyFilterValue,
  nestRelationFilter,
  normalizeConditionValue,
} from '@/core/listFilterUtils'
import {
  RELATED_LIST_FILTER_KEY,
  leafFilterFieldName,
  normalizeListFilterCondition,
  resolveFilterableFieldPathFromCollections,
  resolveListFilterConditionLabel,
  type FilterableField,
} from '@/modules/config/services/listFilterSettings'

describe('boolean list filters', () => {
  it('treats false as a real filter value', () => {
    expect(isEmptyFilterValue(false)).toBe(false)
    expect(isEmptyFilterValue(true)).toBe(false)
  })

  it('coerces checkbox / string boolean values', () => {
    expect(coerceBooleanFilterValue(true)).toBe(true)
    expect(coerceBooleanFilterValue(false)).toBe(false)
    expect(coerceBooleanFilterValue('true')).toBe(true)
    expect(coerceBooleanFilterValue('false')).toBe(false)
    expect(coerceBooleanFilterValue([null])).toBeNull()
    expect(coerceBooleanFilterValue(null)).toBeNull()
  })

  it('builds _eq predicates for true and false', () => {
    expect(
      buildListFilter(
        [{ field: 'is_new', operator: '_eq', value: true, type: 'boolean' }],
        'and',
      ),
    ).toEqual({ is_new: { _eq: true } })

    expect(
      buildListFilter(
        [{ field: 'is_new', operator: '_eq', value: false, type: 'boolean' }],
        'and',
      ),
    ).toEqual({ is_new: { _eq: false } })
  })

  it('drops broken non-binary checkbox array values', () => {
    expect(
      isApplicableFilterCondition({
        field: 'is_new',
        operator: '_eq',
        value: [null],
        type: 'boolean',
      }),
    ).toBe(false)

    expect(
      normalizeConditionValue({
        field: 'is_new',
        operator: '_eq',
        value: [null],
        type: 'boolean',
      }),
    ).toBeNull()

    expect(
      buildListFilter(
        [{ field: 'is_new', operator: '_eq', value: [null], type: 'boolean' }],
        'and',
      ),
    ).toEqual({})
  })

  it('forces binary Checkbox props and clears fluid', () => {
    const props = filterConditionComponentProps(
      { field: 'is_new', component: 'Checkbox' },
      { is_new: { fluid: true } },
    )
    expect(props.binary).toBe(true)
    expect(props.fluid).toBeUndefined()
  })
})

describe('related-list list filters', () => {
  it('nests dotted field paths for related-list child filters', () => {
    expect(nestRelationFilter('equipment_test.name', { _eq: 'X' })).toEqual({
      equipment_test: { name: { _eq: 'X' } },
    })
  })

  it('emits _related_list EXISTS wrapper for reverse child conditions', () => {
    expect(
      buildListFilter(
        [
          {
            field: 'status',
            operator: '_eq',
            value: 'open',
            type: 'string',
            relatedList: {
              collection: 'delivery_item',
              parentField: 'item',
              bindingKey: 'delivery_item',
              label: 'Delivery Item',
              linkKind: 'reverse',
            },
          },
        ],
        'and',
      ),
    ).toEqual({
      [RELATED_LIST_FILTER_KEY]: {
        collection: 'delivery_item',
        parentField: 'item',
        linkKind: 'reverse',
        bindingKey: 'delivery_item',
        filter: { status: { _eq: 'open' } },
      },
    })
  })

  it('emits shared-hub _related_list for sibling via Test', () => {
    expect(
      buildListFilter(
        [
          {
            field: 'equipment_set',
            operator: '_eq',
            value: 'set-1',
            type: 'uuid',
            relatedList: {
              collection: 'equipment_test',
              parentField: 'test_id',
              relatedField: 'test',
              linkKind: 'shared',
              hubCollection: 'test',
              label: 'Equipment Test (via Test)',
            },
          },
        ],
        'and',
      ),
    ).toEqual({
      [RELATED_LIST_FILTER_KEY]: {
        collection: 'equipment_test',
        parentField: 'test_id',
        linkKind: 'shared',
        relatedField: 'test',
        hubCollection: 'test',
        filter: { equipment_set: { _eq: 'set-1' } },
      },
    })
  })

  it('emits related-list match none without a child field predicate', () => {
    expect(
      isApplicableFilterCondition({
        field: '_records',
        operator: '_none',
        value: null,
        relatedList: {
          collection: 'equipment_test',
          parentField: 'test_id',
          relatedField: 'test',
          linkKind: 'shared',
          hubCollection: 'test',
          label: 'Equipment Test (via Test)',
        },
      }),
    ).toBe(true)
    expect(
      buildListFilter(
        [
          {
            field: '_records',
            operator: '_none',
            value: null,
            relatedList: {
              collection: 'equipment_test',
              parentField: 'test_id',
              relatedField: 'test',
              linkKind: 'shared',
              hubCollection: 'test',
              label: 'Equipment Test (via Test)',
            },
          },
        ],
        'and',
      ),
    ).toEqual({
      [RELATED_LIST_FILTER_KEY]: {
        collection: 'equipment_test',
        parentField: 'test_id',
        linkKind: 'shared',
        relatedField: 'test',
        hubCollection: 'test',
        match: 'none',
      },
    })
  })

  it('emits related-list match some for Has records', () => {
    expect(
      buildListFilter(
        [
          {
            field: '_records',
            operator: '_some',
            value: true,
            relatedList: {
              collection: 'equipment_test',
              parentField: 'test_id',
              relatedField: 'test',
              linkKind: 'shared',
            },
          },
        ],
        'and',
      ),
    ).toEqual({
      [RELATED_LIST_FILTER_KEY]: {
        collection: 'equipment_test',
        parentField: 'test_id',
        linkKind: 'shared',
        relatedField: 'test',
        match: 'some',
      },
    })
  })

  it('nests M2O attributes under shared related-list filter', () => {
    expect(
      buildListFilter(
        [
          {
            field: 'equipment_set.name',
            operator: '_contains',
            value: 'ECG',
            type: 'string',
            relatedList: {
              collection: 'equipment_test',
              parentField: 'test_id',
              relatedField: 'test',
              linkKind: 'shared',
            },
          },
        ],
        'and',
      ),
    ).toEqual({
      [RELATED_LIST_FILTER_KEY]: {
        collection: 'equipment_test',
        parentField: 'test_id',
        linkKind: 'shared',
        relatedField: 'test',
        filter: { equipment_set: { name: { _contains: 'ECG' } } },
      },
    })
  })
})

describe('list filter condition labels', () => {
  it('uses a custom label when set', () => {
    expect(
      resolveListFilterConditionLabel(
        {
          field: 'equipment_set',
          label: '  First test  ',
          relatedList: {
            collection: 'equipment_test',
            parentField: 'test_id',
            label: 'Equipment Test (via Test)',
          },
        },
        'Equipment Set',
      ),
    ).toBe('First test')
  })

  it('falls back to the related-list field name', () => {
    expect(
      resolveListFilterConditionLabel(
        {
          field: 'equipment_set',
          relatedList: {
            collection: 'equipment_test',
            parentField: 'test_id',
            label: 'Equipment Test (via Test)',
          },
        },
        'Equipment Set',
      ),
    ).toBe('Equipment Test (via Test) / Equipment Set')
  })

  it('persists a trimmed custom label on the saved condition', () => {
    expect(
      normalizeListFilterCondition({
        id: 'flt_1',
        field: 'equipment_set',
        operator: '_eq',
        value: null,
        label: '  Analyzer  ',
      }),
    ).toEqual({
      id: 'flt_1',
      field: 'equipment_set',
      operator: '_eq',
      value: null,
      label: 'Analyzer',
    })
  })
})

describe('nested filterable field paths', () => {
  const destination: FilterableField = {
    field: 'destination',
    label: 'Destination',
    type: 'uuid',
    component: 'AutoComplete',
    relatedCollection: 'location',
  }
  const locationName: FilterableField = {
    field: 'name',
    label: 'Name',
    type: 'string',
    component: 'InputText',
  }
  const locationRole: FilterableField = {
    field: 'role_id',
    label: 'Role',
    type: 'uuid',
    component: 'AutoComplete',
    relatedCollection: 'role',
  }
  const roleName: FilterableField = {
    field: 'name',
    label: 'Name',
    type: 'string',
    component: 'InputText',
  }

  it('resolves a dotted lookup path to the leaf field metadata', () => {
    expect(
      resolveFilterableFieldPathFromCollections(
        'destination.name',
        'work_order_item',
        {
          work_order_item: [destination],
          location: [locationName, locationRole],
        },
      ),
    ).toEqual({
      ...locationName,
      field: 'destination.name',
      label: 'Destination / Name',
      schemaCollection: 'location',
    })
  })

  it('resolves a second lookup hop', () => {
    expect(
      resolveFilterableFieldPathFromCollections(
        'destination.role_id.name',
        'work_order_item',
        {
          work_order_item: [destination],
          location: [locationName, locationRole],
          role: [roleName],
        },
      )?.schemaCollection,
    ).toBe('role')
  })

  it('returns the leaf api name from a dotted path', () => {
    expect(leafFilterFieldName('destination.role_id.name')).toBe('name')
  })
})
