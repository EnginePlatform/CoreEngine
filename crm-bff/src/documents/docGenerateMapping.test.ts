import { beforeEach, describe, expect, it, vi } from 'vitest'

const findOneRecord = vi.fn()
const findManyRecords = vi.fn()
const loadM2ORelations = vi.fn()
const loadReverseM2OChildren = vi.fn()
const loadEntityMeta = vi.fn()

vi.mock('../adapters/records/facade.js', () => ({
  findOneRecord: (...args: unknown[]) => findOneRecord(...args),
  findManyRecords: (...args: unknown[]) => findManyRecords(...args),
}))
vi.mock('../adapters/records/relations.js', () => ({
  loadM2ORelations: (...args: unknown[]) => loadM2ORelations(...args),
  loadReverseM2OChildren: (...args: unknown[]) => loadReverseM2OChildren(...args),
}))
vi.mock('../schema/entityMeta.js', () => ({
  loadEntityMeta: (...args: unknown[]) => loadEntityMeta(...args),
}))
vi.mock('./docRelatedListOrder.js', () => ({
  sortPayloadByRelatedListOrder: async (
    _collection: string,
    payload: Record<string, unknown>,
  ) => payload,
}))

import {
  applyMappingDisplayLabels,
  buildMappedGenerateDocument,
  extractMappingBindings,
  extractMappingPayloadPaths,
  mappingPathAlternatives,
  loadDocGeneratePayload,
  parseRelatedInclude,
} from './docGenerateMapping.js'

describe('extractMappingPayloadPaths', () => {
  it('expands table item $fields onto the nested _source path', () => {
    expect(
      extractMappingPayloadPaths({
        kind: 'field',
        sections: {
          Untitled: {
            Patient: 'order_id.patient',
            Parameter: {
              items: {
                result: '$result',
                parameter: '$parameter',
              },
              _source: 'work_order_item_work_order_id.work_order_item_param_item',
            },
          },
        },
      }),
    ).toEqual(
      expect.arrayContaining([
        'order_id.patient',
        'work_order_item_work_order_id.work_order_item_param_item.result',
        'work_order_item_work_order_id.work_order_item_param_item.parameter',
      ]),
    )
  })

  it('qualifies section _groupBy against the sourced array', () => {
    expect(
      extractMappingPayloadPaths({
        kind: 'field',
        sections: {
          results: {
            _source: 'work_order_item_param_work_order_id',
            _groupBy: '$item.test_id.test_group_id',
            Group: '$__group',
            Parameter: {
              _source: '$__rows',
              items: { parameter: '$parameter', result: '$result' },
            },
          },
        },
      }),
    ).toEqual(
      expect.arrayContaining([
        'work_order_item_param_work_order_id',
        'work_order_item_param_work_order_id.item.test_id.test_group_id',
        'work_order_item_param_work_order_id.parameter',
        'work_order_item_param_work_order_id.result',
      ]),
    )
    expect(
      extractMappingPayloadPaths({
        kind: 'field',
        sections: {
          results: {
            _source: 'work_order_item_param_work_order_id',
            _groupBy: '$item.test_id.test_group_id',
            Group: '$__group',
          },
        },
      }),
    ).not.toEqual(expect.arrayContaining(['__group', '_groupBy']))
  })

  it('qualifies table sortBy against the sourced array', () => {
    expect(
      extractMappingPayloadPaths(
        {
          kind: 'field',
          sections: {
            results: {
              _source: 'work_order_item_param_work_order_id',
              _groupBy: '$item.test_id.test_group_id',
              Results: {
                _source: '$__rows',
                items: { parameter: '$parameter', result: '$result' },
              },
            },
          },
        },
        {
          blocks: [
            {
              type: 'documentSection',
              data: {
                name: 'results',
                segments: [{ type: 'table', id: 'result_table' }],
              },
            },
          ],
          fieldSchemas: {
            result_table: {
              type: 'table',
              name: 'Results',
              sortBy: 'parameter.sort',
            },
          },
        },
      ),
    ).toEqual(
      expect.arrayContaining([
        'work_order_item_param_work_order_id.parameter.sort',
      ]),
    )
  })
})

describe('parseRelatedInclude', () => {
  it('keeps collection id lists and drops empty keys', () => {
    expect(
      parseRelatedInclude({
        work_order_item: ['a', 'a', 'b'],
        '': ['x'],
        bad: { nope: true },
      }),
    ).toEqual({ work_order_item: ['a', 'b'] })
  })

  it('splits comma-separated relatedInclude ids from the generate flow', () => {
    expect(
      parseRelatedInclude({
        work_order_item: 'item-1, item-2,item-1',
      }),
    ).toEqual({ work_order_item: ['item-1', 'item-2'] })
  })
})

describe('loadDocGeneratePayload', () => {
  const access = { me: { id: 'u1' } as never }

  beforeEach(() => {
    findOneRecord.mockReset()
    findManyRecords.mockReset()
    loadM2ORelations.mockReset()
    loadReverseM2OChildren.mockReset()
    loadEntityMeta.mockReset()
    findOneRecord.mockResolvedValue({
      id: 'wo-1',
      name: 'WO-1',
      order_id: 'ord-1',
    })
    loadM2ORelations.mockImplementation(async (collection: string) => {
      if (collection === 'work_order') {
        return [{ fieldApiName: 'order_id', relatedEntityApiName: 'order' }]
      }
      if (collection === 'order') {
        return [{ fieldApiName: 'patient', relatedEntityApiName: 'patient' }]
      }
      if (collection === 'work_order_item_param') {
        return [{ fieldApiName: 'parameter', relatedEntityApiName: 'test_parameter' }]
      }
      return []
    })
    loadReverseM2OChildren.mockImplementation(async (collection: string) => {
      if (collection === 'work_order') {
        return [{ childEntityApiName: 'work_order_item', fkFieldApiName: 'work_order_id' }]
      }
      if (collection === 'work_order_item') {
        return [{ childEntityApiName: 'work_order_item_param', fkFieldApiName: 'item' }]
      }
      return []
    })
    findManyRecords.mockImplementation(async (collection: string) => {
      if (collection === 'order') {
        return { nodes: [{ id: 'ord-1', name: 'ORD-1', patient: 'pat-1' }] }
      }
      if (collection === 'patient') {
        return { nodes: [{ id: 'pat-1', first_name: 'Ann', last_name: 'Lee' }] }
      }
      if (collection === 'work_order_item') {
        return {
          nodes: [
            { id: 'item-1', work_order_id: 'wo-1', test_id: 't1' },
            { id: 'item-2', work_order_id: 'wo-1', test_id: 't2' },
          ],
        }
      }
      if (collection === 'work_order_item_param') {
        return {
          nodes: [
            { id: 'p1', item: 'item-1', parameter: 'tp-1', result: '10' },
            { id: 'p2', item: 'item-2', parameter: 'tp-2', result: '5' },
          ],
        }
      }
      if (collection === 'test_parameter') {
        return {
          nodes: [
            { id: 'tp-1', description: 'Ferritin', sort: 20 },
            { id: 'tp-2', description: 'Glucose', sort: 10 },
          ],
        }
      }
      return { nodes: [] }
    })
    loadEntityMeta.mockImplementation(async (collection: string) => {
      if (collection === 'patient') {
        return { displayTemplate: '{{last_name}} {{first_name}}' }
      }
      if (collection === 'test_parameter') {
        return { displayTemplate: '{{description}}' }
      }
      return { displayTemplate: '{{name}}' }
    })
  })

  it('loads nested items and params and can keep only relatedInclude ids', async () => {
    const payload = await loadDocGeneratePayload('work_order', 'wo-1', access, {
      work_order_item: ['item-1'],
    })
    const items = payload.work_order_item_work_order_id as Array<Record<string, unknown>>
    expect(items).toHaveLength(1)
    expect(items[0]?.id).toBe('item-1')
    const params = items[0]?.work_order_item_param_item as Array<Record<string, unknown>>
    expect(params).toHaveLength(1)
    expect(params[0]?.result).toBe('10')
  })

  it('replaces terminal M2O values with display templates', async () => {
    const payload = await loadDocGeneratePayload('work_order', 'wo-1', access, null)
    await applyMappingDisplayLabels('work_order', payload, [
      'order_id.patient',
      'work_order_item_work_order_id.work_order_item_param_item.parameter',
    ])
    const order = payload.order_id as Record<string, unknown>
    expect(order.patient).toBe('Lee Ann')
    const items = payload.work_order_item_work_order_id as Array<Record<string, unknown>>
    const params = items[0]?.work_order_item_param_item as Array<Record<string, unknown>>
    expect(params[0]?.parameter).toBe('Ferritin')
  })

  it('keeps a lookup object when a nested table sort path is also requested', async () => {
    const payload = await loadDocGeneratePayload('work_order', 'wo-1', access, null)
    await applyMappingDisplayLabels('work_order', payload, [
      'work_order_item_work_order_id.work_order_item_param_item.parameter',
      'work_order_item_work_order_id.work_order_item_param_item.parameter.sort',
    ])
    const items = payload.work_order_item_work_order_id as Array<Record<string, unknown>>
    const params = items[0]?.work_order_item_param_item as Array<Record<string, unknown>>
    const parameter = params[0]?.parameter as Record<string, unknown>
    expect(parameter.description).toBe('Ferritin')
    expect(parameter.sort).toBe(20)
    expect(parameter.__coreEngineDisplayLabel).toBe('Ferritin')
  })
})

describe('buildMappedGenerateDocument', () => {
  it('fills table rows from nested payload mapping rules', async () => {
    findOneRecord.mockResolvedValue({ id: 'wo-1', name: 'WO-1' })
    loadM2ORelations.mockResolvedValue([])
    loadReverseM2OChildren.mockImplementation(async (collection: string) => {
      if (collection === 'work_order') {
        return [{ childEntityApiName: 'work_order_item', fkFieldApiName: 'work_order_id' }]
      }
      if (collection === 'work_order_item') {
        return [{ childEntityApiName: 'work_order_item_param', fkFieldApiName: 'item' }]
      }
      return []
    })
    findManyRecords.mockImplementation(async (collection: string) => {
      if (collection === 'work_order_item') {
        return { nodes: [{ id: 'item-1', work_order_id: 'wo-1' }] }
      }
      if (collection === 'work_order_item_param') {
        return { nodes: [{ id: 'p1', item: 'item-1', parameter: 'Ferritin', result: '10' }] }
      }
      return { nodes: [] }
    })

    const mapped = await buildMappedGenerateDocument({
      collectionName: 'work_order',
      recordId: 'wo-1',
      access: { me: { id: 'u1' } as never },
      relatedInclude: { work_order_item: ['item-1'] },
      fieldMapping: {
        rules: [
          {
            section: 'Untitled',
            field: 'Name',
            sourcePath: 'name',
            fieldId: 'untitled_name',
          },
          {
            section: 'Untitled',
            field: 'Parameter',
            fieldId: 'untitled_parameter',
            columnKey: 'parameter',
            sourcePath: 'work_order_item_work_order_id.work_order_item_param_item.parameter',
            sourceArrayPath:
              'work_order_item_work_order_id.work_order_item_param_item',
          },
          {
            section: 'Untitled',
            field: 'Parameter',
            fieldId: 'untitled_parameter',
            columnKey: 'result',
            sourcePath: 'work_order_item_work_order_id.work_order_item_param_item.result',
            sourceArrayPath:
              'work_order_item_work_order_id.work_order_item_param_item',
          },
        ],
      },
      templateBody: {
        kind: 'template',
        blocks: [],
        fieldSchemas: {
          untitled_name: { type: 'text', name: 'Name' },
          untitled_parameter: {
            type: 'table',
            name: 'Parameter',
            columns: [{ key: 'parameter' }, { key: 'result' }],
          },
        },
      },
    })

    expect(mapped?.values.Name).toBe('WO-1')
    expect(mapped?.values.Parameter).toEqual([
      { parameter: 'Ferritin', result: '10' },
    ])
  })

  it('keeps nested related scalars after M2O display labels', async () => {
    findOneRecord.mockResolvedValue({
      id: 'wo-1',
      name: '0011',
      patient: 'pat-1',
    })
    loadM2ORelations.mockImplementation(async (collection: string) => {
      if (collection === 'work_order') {
        return [{ fieldApiName: 'patient', relatedEntityApiName: 'patient' }]
      }
      return []
    })
    loadReverseM2OChildren.mockResolvedValue([])
    findManyRecords.mockImplementation(async (collection: string) => {
      if (collection === 'patient') {
        return {
          nodes: [
            {
              id: 'pat-1',
              first_name: 'Piter',
              last_name: 'Armstrong',
              gender: 'men',
              date_of_birth: new Date(2001, 10, 1),
            },
          ],
        }
      }
      return { nodes: [] }
    })
    loadEntityMeta.mockImplementation(async (collection: string) => {
      if (collection === 'patient') {
        return { displayTemplate: '{{last_name}} {{first_name}}' }
      }
      return { displayTemplate: '{{name}}' }
    })

    const mapped = await buildMappedGenerateDocument({
      collectionName: 'work_order',
      recordId: 'wo-1',
      access: { me: { id: 'u1' } as never },
      relatedInclude: null,
      fieldMapping: {
        kind: 'field',
        sections: {
          Untitled: {
            Patient: 'patient',
            Gender: 'patient.gender',
            'Date Of Birth': 'patient.date_of_birth',
          },
        },
      },
      templateBody: {
        kind: 'template',
        blocks: [],
        fieldSchemas: {
          untitled_patient: { type: 'text', name: 'Patient' },
          untitled_gender: { type: 'text', name: 'Gender' },
          untitled_date_of_birth: { type: 'text', name: 'Date Of Birth' },
        },
      },
    })

    expect(mapped?.values.Patient).toBe('Armstrong Piter')
    expect(mapped?.values.Gender).toBe('men')
    expect(mapped?.values['Date Of Birth']).toBe('2001-11-01')
    const sections = mapped?.fieldsExport.sections as
      | Record<string, Record<string, unknown>>
      | undefined
    expect(sections?.Untitled?.Patient).toBe('Armstrong Piter')
    expect(sections?.Untitled?.Gender).toBe('men')
    expect(sections?.Untitled?.['Date Of Birth']).toBe('2001-11-01')
  })

  it('falls back to Work Order name and date when Order is empty', async () => {
    findOneRecord.mockResolvedValue({
      id: 'wo-1',
      name: '0011',
      order_id: null,
      date_created: '2026-12-23 12:30:57.418789+01',
    })
    loadM2ORelations.mockResolvedValue([])
    loadReverseM2OChildren.mockResolvedValue([])
    findManyRecords.mockResolvedValue({ nodes: [] })
    loadEntityMeta.mockResolvedValue({ displayTemplate: '{{name}}' })

    const mapped = await buildMappedGenerateDocument({
      collectionName: 'work_order',
      recordId: 'wo-1',
      access: { me: { id: 'u1' } as never },
      relatedInclude: null,
      fieldMapping: {
        kind: 'field',
        sections: {
          Untitled: {
            Name: 'order_id.name||name',
            'Order Date': 'order_id.order_date||date_created',
          },
        },
      },
      templateBody: {
        kind: 'template',
        blocks: [],
        fieldSchemas: {
          untitled_name: { type: 'text', name: 'Name' },
          untitled_order_date: { type: 'text', name: 'Order Date' },
        },
      },
    })

    expect(mapped?.values.Name).toBe('0011')
    expect(mapped?.values['Order Date']).toBe('2026-12-23')
  })
})

describe('mappingPathAlternatives', () => {
  it('keeps fallback paths and strips date format suffixes', () => {
    expect(mappingPathAlternatives('order_id.name||name')).toEqual([
      'order_id.name',
      'name',
    ])
    expect(mappingPathAlternatives('order_id.order_date#dd/mm/yyyy')).toEqual([
      'order_id.order_date',
    ])
  })
})

describe('extractMappingBindings', () => {
  it('reads scalar and table bindings from a sections mapping', () => {
    expect(
      extractMappingBindings({
        kind: 'field',
        sections: {
          Untitled: {
            Patient: 'patient',
            Parameter: {
              items: { parameter: '$parameter', result: '$result' },
              _source: 'work_order_item_work_order_id.work_order_item_param_item',
            },
          },
        },
      }),
    ).toEqual(
      expect.arrayContaining([
        { field: 'Patient', sourcePath: 'patient' },
        {
          field: 'Parameter',
          columnKey: 'parameter',
          sourceArrayPath:
            'work_order_item_work_order_id.work_order_item_param_item',
          sourcePath:
            'work_order_item_work_order_id.work_order_item_param_item.parameter',
        },
      ]),
    )
  })
})
