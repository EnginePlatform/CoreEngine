import { describe, expect, it } from 'vitest'
import {
  fieldApiNameFromUniqueIndex,
  filterUniqueIndexActions,
  formatUniqueIndexCreateError,
  formatUniqueViolationError,
  isLocationPartitionOnlyUniqueGroup,
  shouldIncludeLocationInUniqueIndex,
  type UniqueIndexAction,
} from './uniqueGroups.js'

describe('formatUniqueViolationError', () => {
  it('returns null for non-unique errors', () => {
    expect(formatUniqueViolationError(null)).toBeNull()
    expect(formatUniqueViolationError(new Error('boom'))).toBeNull()
    expect(formatUniqueViolationError({ code: '23503' })).toBeNull()
  })

  it('does not echo Postgres detail (would leak field values)', () => {
    const message = formatUniqueViolationError({
      code: '23505',
      constraint: 'uq_account_field_phone',
      detail: 'Key (data->>phone)=(076 157 01 69) already exists.',
      message: 'duplicate key value violates unique constraint "uq_account_field_phone"',
    })
    expect(message).toBe('Unique constraint violated (uq_account_field_phone)')
    // Constraint name may mention the field; the conflicting *value* must not appear.
    expect(message).not.toMatch(/076|already exists|Key \(/i)
  })
})

describe('formatUniqueIndexCreateError', () => {
  it('maps duplicate-row index build failures without echoing values', () => {
    const message = formatUniqueIndexCreateError(
      {
        code: '23505',
        message: 'could not create unique index "uq_order_field_name"',
        detail: 'Key (name)=((LOC)-0001) is duplicated.',
      },
      'uq_order_field_name',
    )
    expect(message).toContain('uq_order_field_name')
    expect(message).toContain('field "name"')
    expect(message).toMatch(/duplicate values/i)
    expect(message).toMatch(/Open field "name"/i)
    expect(message).not.toMatch(/\(LOC\)|Key \(/i)
  })

  it('returns null for unrelated errors', () => {
    expect(formatUniqueIndexCreateError(new Error('syntax error'))).toBeNull()
  })
})

describe('filterUniqueIndexActions', () => {
  const actions: UniqueIndexAction[] = [
    {
      type: 'CREATE_UNIQUE_INDEX',
      entityApiName: 'work_order_item',
      indexName: 'uq_work_order_item_field_name',
      sql: 'CREATE … name',
      group: { name: 'field_name', fields: ['name'] },
    },
    {
      type: 'CREATE_UNIQUE_INDEX',
      entityApiName: 'work_order_item',
      indexName: 'uq_work_order_item_field_work_order_id',
      sql: 'CREATE … work_order_id',
      group: { name: 'field_work_order_id', fields: ['work_order_id'] },
    },
    {
      type: 'DROP_UNIQUE_INDEX',
      entityApiName: 'work_order_item',
      indexName: 'uq_work_order_item_field_external_id',
      sql: 'DROP … external_id',
    },
  ]

  it('keeps only actions for the edited field', () => {
    const scoped = filterUniqueIndexActions(actions, ['work_order_id'])
    expect(scoped).toHaveLength(1)
    expect(scoped[0]?.indexName).toBe('uq_work_order_item_field_work_order_id')
  })

  it('matches obsolete DROPs by …_field_{api} suffix', () => {
    const scoped = filterUniqueIndexActions(actions, ['external_id'])
    expect(scoped).toHaveLength(1)
    expect(scoped[0]?.type).toBe('DROP_UNIQUE_INDEX')
  })

  it('returns all actions when scope is empty', () => {
    expect(filterUniqueIndexActions(actions, null)).toEqual(actions)
    expect(filterUniqueIndexActions(actions, [])).toEqual(actions)
  })

  it('fieldApiNameFromUniqueIndex parses single-field index names', () => {
    expect(fieldApiNameFromUniqueIndex('uq_work_order_item_field_name')).toBe(
      'name',
    )
    expect(fieldApiNameFromUniqueIndex('uq_account_email_phone')).toBeNull()
  })
})

describe('location unique index helpers', () => {
  it('includes location only when location-scoped (Share off)', () => {
    expect(
      shouldIncludeLocationInUniqueIndex({
        hasLocationField: true,
        shareAcrossLocations: false,
      }),
    ).toBe(true)
    expect(
      shouldIncludeLocationInUniqueIndex({
        hasLocationField: true,
        shareAcrossLocations: true,
      }),
    ).toBe(false)
    expect(
      shouldIncludeLocationInUniqueIndex({
        hasLocationField: false,
        shareAcrossLocations: false,
      }),
    ).toBe(false)
  })

  it('rejects location_id-only unique groups', () => {
    expect(
      isLocationPartitionOnlyUniqueGroup({
        name: 'field_location_id',
        fields: ['location_id'],
      }),
    ).toBe(true)
    expect(
      isLocationPartitionOnlyUniqueGroup({
        name: 'field_name',
        fields: ['name'],
      }),
    ).toBe(false)
  })
})
