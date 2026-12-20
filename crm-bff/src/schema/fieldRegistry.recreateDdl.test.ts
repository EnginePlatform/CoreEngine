import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  query,
  applyDdlActions,
  planEntityDdlSync,
  scrubFieldRelationFromLayouts,
} = vi.hoisted(() => ({
  query: vi.fn(),
  applyDdlActions: vi.fn(async () => ({ applied: 1, skipped: 0, errors: [] })),
  planEntityDdlSync: vi.fn(async () => [
    {
      type: 'ADD_COLUMN',
      entityApiName: 'worklist_item',
      fieldApiName: 'status',
      sql: `ALTER TABLE crm_schema.worklist_item ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'draft'`,
      message: 'Add envelope column worklist_item.status',
    },
  ]),
  scrubFieldRelationFromLayouts: vi.fn(async () => 1),
}))

vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
}))
vi.mock('../computed/fieldMeta.js', () => ({
  clearComputedFieldMetaCache: vi.fn(),
  resolveFieldReadonly: vi.fn((_a, _b, _c, _d, value) => value),
}))
vi.mock('../computed/applyAutoNumber.js', () => ({
  ensureAutoNumberCounter: vi.fn(),
  syncAutoNumberCounterFromOptions: vi.fn(),
}))
vi.mock('../computed/autoNumberFormat.js', () => ({
  buildAutoNumberFieldOptions: vi.fn(),
}))
vi.mock('../computed/computedSensitivity.js', () => ({
  loadStoredSensitivityByEntity: vi.fn(async () => new Map()),
  requiredComputedSensitivity: vi.fn(async () => 0),
}))
vi.mock('../services/fieldSecurity.js', () => ({
  clampSensitivity: (n: number) => n,
  clearFieldSecurityCache: vi.fn(),
}))
vi.mock('../adapters/records/relations.js', () => ({
  clearRecordRelationsCache: vi.fn(),
}))
vi.mock('../adapters/postgresUsers.js', () => ({
  clearUsersProfileColumnCache: vi.fn(),
}))
vi.mock('./ddlSync.js', () => ({
  applyDdlActions,
  planDropColumn: vi.fn(),
  planDropTable: vi.fn(),
  planEntityDdlSync,
}))
vi.mock('./uniqueGroups.js', () => ({
  applyUniqueIndexActions: vi.fn(),
  filterUniqueIndexActions: vi.fn((actions: unknown[]) => actions),
  planUniqueIndexActions: vi.fn(async () => []),
}))
vi.mock('./layoutFieldScrub.js', () => ({
  scrubFieldRelationFromLayouts,
}))
vi.mock('./crmStorage.js', async () => {
  const actual = await vi.importActual<typeof import('./crmStorage.js')>(
    './crmStorage.js',
  )
  return {
    ...actual,
    clearCrmStorageCache: vi.fn(),
  }
})
vi.mock('./entityMeta.js', () => ({
  resolveEntityDefaultFieldSensitivity: vi.fn(async () => 0),
  updateEntityMeta: vi.fn(),
}))

import { createRegistryField } from './fieldRegistry.js'

describe('createRegistryField recreate same apiName', () => {
  beforeEach(() => {
    query.mockReset()
    applyDdlActions.mockClear()
    planEntityDdlSync.mockClear()
    scrubFieldRelationFromLayouts.mockClear()
  })

  it('runs DDL for envelope status so delete+recreate re-adds the column', async () => {
    query.mockImplementation(async (sql: string) => {
      const text = String(sql)
      if (text.includes('FROM public.entities')) {
        return [
          {
            id: 'ent1',
            backend_target: 'SUPABASE',
            backend_config: { storage: 'typed' },
          },
        ]
      }
      if (text.includes('COALESCE(MAX(sort)')) {
        return [{ next: '20' }]
      }
      if (text.includes('INSERT INTO public.fields')) {
        return [{ id: 'fld-status' }]
      }
      if (text.includes('FROM public.fields f')) {
        return [
          {
            id: 'fld-status',
            api_name: 'status',
            label: 'Status',
            field_type: 'STRING',
            interface: 'select-dropdown',
            options: { default: 'draft', choices: [] },
            display_options: {},
            label_translations: null,
            required: false,
            readonly: false,
            hidden: false,
            sort: 10,
            is_system: false,
            is_unique: false,
            is_indexed: false,
            sensitivity: 0,
            relation_kind: null,
            related_entity_api_name: null,
            junction_entity_api_name: null,
          },
        ]
      }
      return []
    })

    await createRegistryField('worklist_item', {
      apiName: 'status',
      label: 'Status',
      type: 'STRING',
      interface: 'select-dropdown',
      options: {
        default: 'draft',
        choices: [{ text: 'Draft', value: 'draft' }],
      },
    })

    expect(planEntityDdlSync).toHaveBeenCalled()
    expect(applyDdlActions).toHaveBeenCalled()
    expect(scrubFieldRelationFromLayouts).toHaveBeenCalledWith(
      'worklist_item',
      'status',
      { resetM2oComponent: true },
    )
  })
})
