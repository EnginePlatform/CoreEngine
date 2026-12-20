import { describe, expect, it } from 'vitest'
import {
  buildStatusEnvelopeColumnDdl,
  quoteStatusDefaultLiteral,
} from './ddlSync.js'

describe('status envelope default', () => {
  it('keeps legacy published when default missing/unsafe', () => {
    expect(quoteStatusDefaultLiteral(null)).toBe('published')
    expect(quoteStatusDefaultLiteral('')).toBe('published')
    expect(quoteStatusDefaultLiteral("'; drop table")).toBe('published')
  })

  it('accepts picklist defaults', () => {
    expect(quoteStatusDefaultLiteral('draft')).toBe('draft')
    expect(quoteStatusDefaultLiteral('fulfilled')).toBe('fulfilled')
    expect(buildStatusEnvelopeColumnDdl('draft')).toBe(
      `text NOT NULL DEFAULT 'draft'`,
    )
  })
})
