import { describe, expect, it } from 'vitest'
import {
  diffNewIncomingMessageIds,
  extractIncomingMessageAlert,
  getIncomingMessageUnreadCount,
  incomingMessageRecordPath,
  processIncomingMessageAlertPoll,
  publishIncomingMessageUnreadCount,
  seenStorageKeyForUser,
  subscribeIncomingMessageUnreadCount,
  truncateIncomingMessageBody,
} from './incomingMessageAlerts'

describe('truncateIncomingMessageBody', () => {
  it('strips html and truncates to max chars', () => {
    expect(truncateIncomingMessageBody('<p>Hello&nbsp;world</p>', 100)).toBe(
      'Hello world',
    )
    const long = 'x'.repeat(120)
    expect(truncateIncomingMessageBody(long, 100)).toBe(`${'x'.repeat(99)}…`)
  })
})

describe('extractIncomingMessageAlert', () => {
  it('returns null without id', () => {
    expect(extractIncomingMessageAlert({ subject: 'Hi' })).toBeNull()
  })

  it('keeps subject separate from name and includes body preview', () => {
    expect(
      extractIncomingMessageAlert({
        id: 'im-1',
        name: '0046',
        subject: 'Quote',
        body: '<p>Hello from sales</p>',
        from_email: 'a@example.com',
      }),
    ).toEqual({
      id: 'im-1',
      subject: 'Quote',
      bodyPreview: 'Hello from sales',
      fromLabel: 'a@example.com',
    })
  })

  it('leaves subject empty when unset (does not fall back to name)', () => {
    expect(
      extractIncomingMessageAlert({
        id: 'im-2',
        name: '0046',
        body: 'Toast demo 4',
        from_user: { first_name: 'Ada', last_name: 'Lovelace' },
      }),
    ).toEqual({
      id: 'im-2',
      subject: '',
      bodyPreview: 'Toast demo 4',
      fromLabel: 'Ada Lovelace',
    })
  })
})

describe('diffNewIncomingMessageIds', () => {
  it('returns only unseen ids in order', () => {
    const seen = new Set(['a', 'b'])
    expect(diffNewIncomingMessageIds(seen, ['a', 'c', 'b', 'd'])).toEqual([
      'c',
      'd',
    ])
  })
})

describe('processIncomingMessageAlertPoll', () => {
  it('seeds older rows without alerting on first poll', () => {
    const seen = new Set<string>()
    const sessionStartedAtMs = Date.parse('2026-12-06T17:00:00.000Z')
    const result = processIncomingMessageAlertPoll(
      [
        {
          id: '1',
          subject: 'A',
          date_created: '2026-12-06T16:00:00.000Z',
        },
        {
          id: '2',
          subject: 'B',
          date_created: '2026-12-06T16:30:00.000Z',
        },
      ],
      { seen, seeded: false, sessionStartedAtMs, seedGraceMs: 60_000 },
    )
    expect(result.alerts).toEqual([])
    expect(result.seeded).toBe(true)
    expect(seen.has('1')).toBe(true)
    expect(seen.has('2')).toBe(true)
  })

  it('toasts rows created after page load even when first poll is late', () => {
    const seen = new Set<string>()
    const sessionStartedAtMs = Date.parse('2026-12-06T17:00:00.000Z')
    const result = processIncomingMessageAlertPoll(
      [
        {
          id: 'old',
          subject: 'Old',
          date_created: '2026-12-06T16:00:00.000Z',
        },
        {
          id: 'fresh',
          subject: 'Just arrived',
          body: 'Hello body',
          from_email: 'a@b.c',
          date_created: '2026-12-06T17:05:00.000Z',
        },
      ],
      { seen, seeded: false, sessionStartedAtMs, seedGraceMs: 60_000 },
    )
    expect(result.alerts).toEqual([
      {
        id: 'fresh',
        subject: 'Just arrived',
        bodyPreview: 'Hello body',
        fromLabel: 'a@b.c',
      },
    ])
    expect(seen.has('old')).toBe(true)
    expect(seen.has('fresh')).toBe(true)
  })

  it('seeds empty inbox without false positives later', () => {
    const seen = new Set<string>()
    const first = processIncomingMessageAlertPoll([], { seen, seeded: false })
    expect(first.seeded).toBe(true)
    expect(first.alerts).toEqual([])
    const second = processIncomingMessageAlertPoll(
      [{ id: '9', subject: 'Arrived', from_email: 'n@e.w' }],
      { seen, seeded: first.seeded },
    )
    expect(second.alerts).toEqual([
      { id: '9', subject: 'Arrived', bodyPreview: '', fromLabel: 'n@e.w' },
    ])
  })

  it('alerts only for newly appeared ids', () => {
    const seen = new Set(['1'])
    const result = processIncomingMessageAlertPoll(
      [
        { id: '1', subject: 'Old' },
        { id: '2', subject: 'New', from_email: 'x@y.z' },
      ],
      { seen, seeded: true },
    )
    expect(result.alerts).toEqual([
      { id: '2', subject: 'New', bodyPreview: '', fromLabel: 'x@y.z' },
    ])
    expect(seen.has('2')).toBe(true)
  })
})

describe('incomingMessageRecordPath', () => {
  it('builds detail route', () => {
    expect(incomingMessageRecordPath('abc/def')).toBe(
      '/object/incoming_message/abc%2Fdef',
    )
  })
})

describe('seenStorageKeyForUser', () => {
  it('scopes storage by user', () => {
    expect(seenStorageKeyForUser('user-1')).toContain('user-1')
  })
})

describe('incoming message unread count', () => {
  it('publishes count to subscribers', () => {
    const seen: number[] = []
    const stop = subscribeIncomingMessageUnreadCount((count) => {
      seen.push(count)
    })
    publishIncomingMessageUnreadCount(3)
    publishIncomingMessageUnreadCount(-1)
    expect(getIncomingMessageUnreadCount()).toBe(0)
    expect(seen.at(-2)).toBe(3)
    expect(seen.at(-1)).toBe(0)
    stop()
  })
})
