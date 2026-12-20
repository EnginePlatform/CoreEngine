import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  query,
  applyDdlActions,
  planDropTable,
  planDropColumn,
} = vi.hoisted(() => {
  const query = vi.fn()
  const applyDdlActions = vi.fn(async () => ({
    applied: 1,
    skipped: 0,
    errors: [],
  }))
  const planDropTable = vi.fn(
    (params: { entityApiName: string; schema: string; table: string }) => ({
      type: 'DROP_TABLE',
      entityApiName: params.entityApiName,
      sql: `DROP TABLE IF EXISTS "${params.schema}"."${params.table}" CASCADE`,
      message: `Drop table ${params.schema}.${params.table}`,
    }),
  )
  const planDropColumn = vi.fn(
    (params: {
      entityApiName: string
      schema: string
      table: string
      column: string
    }) => ({
      type: 'DROP_COLUMN',
      entityApiName: params.entityApiName,
      fieldApiName: params.column,
      sql: `ALTER TABLE "${params.schema}"."${params.table}" DROP COLUMN IF EXISTS "${params.column}" CASCADE`,
      message: `Drop column ${params.schema}.${params.table}.${params.column}`,
    }),
  )
  return { query, applyDdlActions, planDropTable, planDropColumn }
})

vi.mock('../db/pool.js', () => ({
  query: (...args: unknown[]) => query(...args),
}))

vi.mock('../computed/fieldMeta.js', () => ({
  clearComputedFieldMetaCache: vi.fn(),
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
  requiredComputedSensitivity: vi.fn(() => 0),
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
  planDropTable,
  planDropColumn,
  planEntityDdlSync: vi.fn(async () => []),
}))
vi.mock('./uniqueGroups.js', () => ({
  applyUniqueIndexActions: vi.fn(),
  filterUniqueIndexActions: vi.fn((actions: unknown[]) => actions),
  planUniqueIndexActions: vi.fn(async () => []),
}))
vi.mock('./layoutFieldScrub.js', () => ({
  scrubFieldRelationFromLayouts: vi.fn(async () => 0),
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

import { deleteRegistryEntity } from './entityRegistry.js'
import { deleteRegistryField } from './fieldRegistry.js'

describe('deleteRegistryEntity dropPhysical', () => {
  beforeEach(() => {
    query.mockReset()
    applyDdlActions.mockClear()
    planDropTable.mockClear()
  })

  it('DROPs typed table even when entity is already soft-deleted', async () => {
    query.mockResolvedValueOnce([
      {
        id: 'e1',
        backend_target: 'SUPABASE',
        backend_config: { storage: 'typed' },
        deleted_at: '2026-12-11T10:00:00Z',
      },
    ])

    const ok = await deleteRegistryEntity('visit', { dropPhysical: true })
    expect(ok).toBe(true)
    expect(planDropTable).toHaveBeenCalledWith({
      entityApiName: 'visit',
      schema: 'crm_schema',
      table: 'visit',
    })
    expect(applyDdlActions).toHaveBeenCalledTimes(1)
    // No second UPDATE soft-delete when already deleted
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('DROPs before soft-delete on live entities', async () => {
    const order: string[] = []
    applyDdlActions.mockImplementation(async () => {
      order.push('drop')
      return { applied: 1, skipped: 0, errors: [] }
    })
    query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('UPDATE public.entities')) {
        order.push('soft-delete')
        return []
      }
      return [
        {
          id: 'e2',
          backend_target: 'SUPABASE',
          backend_config: { storage: 'typed', table: 'zz_demo' },
          deleted_at: null,
        },
      ]
    })

    const ok = await deleteRegistryEntity('zz_demo', { dropPhysical: true })
    expect(ok).toBe(true)
    expect(order).toEqual(['drop', 'soft-delete'])
  })

  it('skips DROP when dropPhysical is false', async () => {
    query.mockImplementation(async (sql: string) => {
      if (String(sql).includes('UPDATE public.entities')) return []
      return [
        {
          id: 'e3',
          backend_target: 'SUPABASE',
          backend_config: { storage: 'typed' },
          deleted_at: null,
        },
      ]
    })

    await deleteRegistryEntity('customer', { dropPhysical: false })
    expect(applyDdlActions).not.toHaveBeenCalled()
  })
})

describe('deleteRegistryField dropPhysical', () => {
  beforeEach(() => {
    query.mockReset()
    applyDdlActions.mockClear()
    planDropColumn.mockClear()
  })

  it('DROPs column before deleting the registry field row', async () => {
    const order: string[] = []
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
      if (text.includes('FROM public.fields') && text.includes('api_name')) {
        return [{ id: 'f1', is_system: false }]
      }
      if (text.includes('DELETE FROM public.fields')) {
        order.push('registry-delete')
        return []
      }
      if (text.includes('sync_version')) {
        return []
      }
      return []
    })
    applyDdlActions.mockImplementation(async () => {
      order.push('drop')
      return { applied: 1, skipped: 0, errors: [] }
    })

    const ok = await deleteRegistryField('account', 'industry', {
      dropPhysical: true,
    })
    expect(ok).toBe(true)
    expect(order[0]).toBe('drop')
    expect(order).toContain('registry-delete')
    expect(planDropColumn).toHaveBeenCalledWith({
      entityApiName: 'account',
      schema: 'crm_schema',
      table: 'account',
      column: 'industry',
    })
  })

  it('still DROPs orphan columns when registry field is already gone', async () => {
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
      if (text.includes('FROM public.fields')) {
        return []
      }
      return []
    })

    const ok = await deleteRegistryField('account', 'industry', {
      dropPhysical: true,
    })
    expect(ok).toBe(false)
    expect(applyDdlActions).toHaveBeenCalledTimes(1)
  })
})
