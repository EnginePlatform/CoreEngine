import { describe, expect, it } from 'vitest'
import type { FieldDefinition, RelationDefinition } from '@/interfaces'
import {
  createRelatedFieldTreeSession,
  filterRelatedFieldPickerNodes,
  filterRelatedFieldTreeNodes,
  pruneSelectedRelatedFieldTreeNodes,
  type RelatedFieldTreeDataSource,
  type RelatedFieldTreeNode,
} from './relatedFieldTree'

function field(
  collection: string,
  name: string,
  note: string,
  extras: Partial<FieldDefinition> = {},
): FieldDefinition {
  return {
    collection,
    field: name,
    type: extras.type ?? 'string',
    meta: { note, ...(extras.meta ?? {}) },
    schema: extras.schema ?? null,
  }
}

const accountFields: FieldDefinition[] = [
  field('account', 'id', 'Id'),
  field('account', 'name', 'Name'),
  field('account', 'user_updated', 'Updated by'),
]

const userFields: FieldDefinition[] = [
  field('users', 'id', 'Id'),
  field('users', 'email', 'Email'),
  field('users', 'name', 'Name'),
  field('users', 'profile', 'Profile'),
  field('users', 'location_id', 'Location'),
  field('users', 'date_created', 'Date Created'),
  field('users', 'user_updated', 'User Updated'),
]

const profileFields: FieldDefinition[] = [
  field('profile', 'name', 'Name'),
  field('profile', 'equipment', 'Equipment', {
    type: 'alias',
    meta: { note: 'Equipment', interface: 'list-m2m' },
  }),
]

const locationFields: FieldDefinition[] = [
  field('location', 'name', 'Name'),
  field('location', 'role', 'Role'),
]

const roleFields: FieldDefinition[] = [field('role', 'name', 'Name')]

const equipmentFields: FieldDefinition[] = [field('equipment', 'name', 'Name')]

const relations: RelationDefinition[] = [
  {
    collection: 'account',
    field: 'user_updated',
    related_collection: 'users',
  },
  {
    collection: 'users',
    field: 'profile',
    related_collection: 'profile',
  },
  {
    collection: 'users',
    field: 'location_id',
    related_collection: 'location',
  },
  {
    collection: 'profile',
    field: 'equipment',
    related_collection: 'equipment',
  },
  {
    collection: 'location',
    field: 'role',
    related_collection: 'role',
  },
]

const fieldsByCollection: Record<string, FieldDefinition[]> = {
  account: accountFields,
  users: userFields,
  profile: profileFields,
  location: locationFields,
  role: roleFields,
  equipment: equipmentFields,
}

function createSource(): RelatedFieldTreeDataSource & {
  fieldLoads: string[]
} {
  const fieldLoads: string[] = []
  return {
    fieldLoads,
    fieldsForCollection: async (collection) => {
      fieldLoads.push(collection)
      return fieldsByCollection[collection] ?? []
    },
    relations: async () => relations,
  }
}

describe('createRelatedFieldTreeSession', () => {
  it('loads root fields without related children', async () => {
    const source = createSource()
    const session = createRelatedFieldTreeSession({
      collection: 'account',
      source,
    })

    const nodes = await session.loadRoot()
    const updatedBy = nodes.find((node) => node.key === 'user_updated')

    expect(source.fieldLoads).toEqual(['account'])
    expect(nodes.map((node) => node.key)).toEqual([
      'id',
      'name',
      'user_updated',
    ])
    expect(updatedBy?.expandable).toBe(true)
    expect(updatedBy?.childrenLoaded).toBe(false)
    expect(updatedBy?.children).toEqual([])
    expect(nodes.some((node) => node.key.includes('.'))).toBe(false)
  })

  it('expands a lookup on request', async () => {
    const source = createSource()
    const session = createRelatedFieldTreeSession({
      collection: 'account',
      source,
    })
    await session.loadRoot()

    const nodes = await session.expand('user_updated')
    const updatedBy = nodes.find((node) => node.key === 'user_updated')

    expect(source.fieldLoads).toEqual(['account', 'users'])
    expect(updatedBy?.childrenLoaded).toBe(true)
    expect(updatedBy?.children.map((node) => node.key)).toEqual([
      'user_updated.date_created',
      'user_updated.email',
      'user_updated.id',
      'user_updated.name',
      'user_updated.user_updated',
      'user_updated.location_id',
      'user_updated.profile',
    ])
    expect(session.findNode('user_updated.email')?.value).toBe(
      'user_updated.email',
    )
  })

  it('allows a second hop and blocks a third hop', async () => {
    const session = createRelatedFieldTreeSession({
      collection: 'account',
      source: createSource(),
    })
    await session.loadRoot()
    await session.expand('user_updated')
    const afterSecondHop = await session.expand('user_updated.location_id')
    const location = afterSecondHop
      .find((node) => node.key === 'user_updated')
      ?.children.find((node) => node.key === 'user_updated.location_id')
    const role = location?.children.find(
      (node) => node.key === 'user_updated.location_id.role',
    )

    expect(location?.childrenLoaded).toBe(true)
    expect(role?.expandable).toBe(false)
    expect(role?.children).toEqual([])

    const afterThirdHop = await session.expand('user_updated.location_id.role')
    expect(
      afterThirdHop
        .find((node) => node.key === 'user_updated')
        ?.children.find((node) => node.key === 'user_updated.location_id')
        ?.children.find((node) => node.key === 'user_updated.location_id.role')
        ?.children,
    ).toEqual([])
  })

  it('restores a saved path by expanding only ancestors', async () => {
    const source = createSource()
    const session = createRelatedFieldTreeSession({
      collection: 'account',
      source,
    })

    const nodes = await session.ensurePath('user_updated.profile.equipment')
    const updatedBy = nodes.find((node) => node.key === 'user_updated')
    const profile = updatedBy?.children.find(
      (node) => node.key === 'user_updated.profile',
    )
    const location = updatedBy?.children.find(
      (node) => node.key === 'user_updated.location_id',
    )

    expect(source.fieldLoads).toEqual(['account', 'users', 'profile'])
    expect(updatedBy?.childrenLoaded).toBe(true)
    expect(profile?.childrenLoaded).toBe(true)
    expect(location?.childrenLoaded).toBe(false)
    expect(session.labelForPath('user_updated.profile.equipment')).toBe(
      'Updated by / Profile / Equipment',
    )
  })

  it('filters loaded branches and keeps matching lookup stubs', async () => {
    const session = createRelatedFieldTreeSession({
      collection: 'account',
      source: createSource(),
    })
    const root = await session.loadRoot()
    expect(
      filterRelatedFieldTreeNodes(root, 'email').map((node) => node.key),
    ).toEqual([])

    const expanded = await session.expand('user_updated')
    expect(
      filterRelatedFieldTreeNodes(expanded, 'email').map((node) => node.key),
    ).toEqual(['user_updated'])
  })

  it('hides system fields except Name and Location until requested', async () => {
    const session = createRelatedFieldTreeSession({
      collection: 'account',
      source: createSource(),
    })
    const root = await session.loadRoot()
    expect(
      filterRelatedFieldPickerNodes(root, { showSystemFields: false }).map(
        (node) => node.key,
      ),
    ).toEqual(['name'])

    const expanded = await session.expand('user_updated')
    const updatedBy = expanded.find((node) => node.key === 'user_updated')
    expect(
      filterRelatedFieldPickerNodes(updatedBy?.children ?? [], {
        showSystemFields: false,
      }).map((node: RelatedFieldTreeNode) => node.key),
    ).toEqual([
      'user_updated.email',
      'user_updated.name',
      'user_updated.location_id',
      'user_updated.profile',
    ])

    expect(
      filterRelatedFieldPickerNodes(updatedBy?.children ?? [], {
        showSystemFields: true,
      }).map((node) => node.key),
    ).toContain('user_updated.date_created')
  })

  it('writableOnly keeps Name and Location and drops readonly system fields', async () => {
    const writableUsers = [
      ...userFields,
      field('users', 'locked_note', 'Locked note', {
        meta: { note: 'Locked note', readonly: true },
      }),
    ]
    const session = createRelatedFieldTreeSession({
      collection: 'account',
      writableOnly: true,
      source: {
        fieldsForCollection: async (collection) => {
          if (collection === 'account') {
            return [
              field('account', 'id', 'Id', { meta: { note: 'Id', readonly: true } }),
              field('account', 'name', 'Name'),
              field('account', 'location_id', 'Location', {
                meta: { note: 'Location', readonly: true },
              }),
              field('account', 'user_updated', 'Updated by', {
                meta: { note: 'Updated by', readonly: true },
              }),
              field('account', 'status_id', 'Status'),
            ]
          }
          if (collection === 'users') return writableUsers
          return fieldsByCollection[collection] ?? []
        },
        relations: async () => [
          ...relations,
          {
            collection: 'account',
            field: 'status_id',
            related_collection: 'users',
          },
          {
            collection: 'account',
            field: 'location_id',
            related_collection: 'location',
          },
        ],
      },
    })

    const root = await session.loadRoot()
    expect(root.map((node) => node.key)).toEqual(['name', 'location_id', 'status_id'])

    const expanded = await session.expand('status_id')
    const status = expanded.find((node) => node.key === 'status_id')
    expect(status?.children.map((node) => node.key)).toEqual([
      'status_id.email',
      'status_id.name',
      'status_id.location_id',
      'status_id.profile',
    ])
  })

  it('omits excluded fields from every tree level', async () => {
    const session = createRelatedFieldTreeSession({
      collection: 'account',
      excludeFields: ['id'],
      source: createSource(),
    })

    const root = await session.loadRoot()
    expect(root.map((node) => node.key)).toEqual(['name', 'user_updated'])

    const expanded = await session.expand('user_updated')
    const updatedBy = expanded.find((node) => node.key === 'user_updated')
    expect(updatedBy?.children.map((node) => node.key)).not.toContain(
      'user_updated.id',
    )
  })

  it('keeps lookup hops that can reach a target related collection', async () => {
    const worklistFields: FieldDefinition[] = [
      field('worklist', 'name', 'Name'),
      field('worklist', 'equipment_set', 'Equipment set'),
      field('worklist', 'test', 'Test'),
    ]
    const equipmentSetFields: FieldDefinition[] = [
      field('equipment_set', 'name', 'Name'),
      field('equipment_set', 'equipment_id', 'Equipment'),
    ]
    const equipmentWithReport: FieldDefinition[] = [
      field('equipment', 'name', 'Name'),
      field('equipment', 'report', 'Report'),
    ]
    const testFields: FieldDefinition[] = [field('test', 'name', 'Name')]
    const docTemplateFields: FieldDefinition[] = [
      field('doc_template', 'name', 'Name'),
    ]
    const worklistRelations: RelationDefinition[] = [
      {
        collection: 'worklist',
        field: 'equipment_set',
        related_collection: 'equipment_set',
      },
      {
        collection: 'worklist',
        field: 'test',
        related_collection: 'test',
      },
      {
        collection: 'equipment_set',
        field: 'equipment_id',
        related_collection: 'equipment',
      },
      {
        collection: 'equipment',
        field: 'report',
        related_collection: 'doc_template',
      },
    ]
    const source: RelatedFieldTreeDataSource = {
      fieldsForCollection: async (collection) => {
        if (collection === 'worklist') return worklistFields
        if (collection === 'equipment_set') return equipmentSetFields
        if (collection === 'equipment') return equipmentWithReport
        if (collection === 'test') return testFields
        if (collection === 'doc_template') return docTemplateFields
        return []
      },
      relations: async () => worklistRelations,
    }

    const session = createRelatedFieldTreeSession({
      collection: 'worklist',
      reachableRelatedCollection: 'doc_template',
      source,
    })

    const root = await session.loadRoot()
    expect(root.map((node) => node.key)).toEqual(['equipment_set'])

    const withSet = await session.expand('equipment_set')
    const equipmentSet = withSet.find((node) => node.key === 'equipment_set')
    expect(equipmentSet?.children.map((node) => node.key)).toEqual([
      'equipment_set.equipment_id',
    ])

    const withEquipment = await session.expand('equipment_set.equipment_id')
    const equipment = withEquipment
      .find((node) => node.key === 'equipment_set')
      ?.children.find((node) => node.key === 'equipment_set.equipment_id')
    expect(equipment?.children.map((node) => node.key)).toEqual([
      'equipment_set.equipment_id.report',
    ])
    expect(
      equipment?.children.find(
        (node) => node.key === 'equipment_set.equipment_id.report',
      )?.expandable,
    ).toBe(false)
  })

  it('applies includeField at every tree level', async () => {
    const session = createRelatedFieldTreeSession({
      collection: 'account',
      includeField: (item) => item.field !== 'user_updated',
      source: createSource(),
    })

    const root = await session.loadRoot()
    expect(root.map((node) => node.key)).toEqual(['id', 'name'])
  })

  it('loads remaining related collections on expandRemaining', async () => {
    const source = createSource()
    const session = createRelatedFieldTreeSession({
      collection: 'account',
      source,
    })
    await session.loadRoot()
    const nodes = await session.expandRemaining()
    const updatedBy = nodes.find((node) => node.key === 'user_updated')

    expect(source.fieldLoads).toEqual(
      expect.arrayContaining(['account', 'users', 'profile', 'location']),
    )
    expect(updatedBy?.childrenLoaded).toBe(true)
    expect(
      updatedBy?.children.find((node) => node.key === 'user_updated.profile')
        ?.childrenLoaded,
    ).toBe(true)
  })
})

describe('pruneSelectedRelatedFieldTreeNodes', () => {
  it('keeps selected lookups so related fields stay addable', () => {
    const nodes: RelatedFieldTreeNode[] = [
      {
        key: 'user_updated',
        label: 'Updated by',
        labelPath: 'Updated by',
        value: 'user_updated',
        field: 'user_updated',
        owningCollection: 'account',
        relatedCollection: 'users',
        expandable: true,
        readonly: true,
        childrenLoaded: true,
        children: [
          {
            key: 'user_updated.email',
            label: 'Email',
            labelPath: 'Updated by / Email',
            value: 'user_updated.email',
            field: 'email',
            owningCollection: 'users',
            relatedCollection: null,
            expandable: false,
            readonly: false,
            childrenLoaded: true,
            children: [],
          },
        ],
      },
      {
        key: 'name',
        label: 'Name',
        labelPath: 'Name',
        value: 'name',
        field: 'name',
        owningCollection: 'account',
        relatedCollection: null,
        expandable: false,
        readonly: false,
        childrenLoaded: true,
        children: [],
      },
    ]

    const pruned = pruneSelectedRelatedFieldTreeNodes(
      nodes,
      new Set(['user_updated', 'name']),
    )
    expect(pruned.map((node) => node.key)).toEqual(['user_updated'])
    expect(pruned[0]?.children.map((node) => node.key)).toEqual([
      'user_updated.email',
    ])
  })
})
