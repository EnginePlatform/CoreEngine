import { describe, expect, it } from 'vitest'
import { planDropColumn, planDropTable } from './ddlSync.js'

describe('ddlSync dropPhysical planners', () => {
  it('plans DROP TABLE … CASCADE', () => {
    const action = planDropTable({
      entityApiName: 'visit',
      schema: 'crm_schema',
      table: 'visit',
    })
    expect(action.type).toBe('DROP_TABLE')
    expect(action.sql).toBe('DROP TABLE IF EXISTS "crm_schema"."visit" CASCADE')
  })

  it('plans DROP COLUMN … CASCADE', () => {
    const action = planDropColumn({
      entityApiName: 'account',
      schema: 'crm_schema',
      table: 'account',
      column: 'industry',
    })
    expect(action.type).toBe('DROP_COLUMN')
    expect(action.sql).toBe(
      'ALTER TABLE "crm_schema"."account" DROP COLUMN IF EXISTS "industry" CASCADE',
    )
  })
})
