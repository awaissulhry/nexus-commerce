import { describe, expect, it } from 'vitest'
import { askOf, flagOf } from './ask-flag'
import type { CallRow } from './store'

/**
 * owr-s5-14 (look/S5.md W-19; walk 19 "you see Designer · Logo missing · Answered") — which ask the basket page shows, pure (written, run
 * at the end: Owner rule): the open one, else the newest answered one; a cancelled ask shows nothing; a problem is never an ask.
 */

const NOW = new Date('2026-11-30T10:00:00.000Z')

/** A call row as ./store.ts readCalls reads it — every column of its select, and the type's code. */
const row = (id: string, typeCode: string, status: CallRow['status'], sentAt: string, extra: Partial<CallRow> = {}): CallRow => ({
  id,
  bundleId: '00000000-0000-4000-8000-0000000b0405',
  typeId: '00000000-0000-4000-8000-00000000c001',
  status,
  sentAt: new Date(sentAt),
  escalatedAt: null,
  solvedAt: status === 'SOLVED' ? new Date(new Date(sentAt).getTime() + 60_000) : null,
  resolutionNote: null,
  spot: null,
  workerId: null,
  deviceId: null,
  // owr-s5-15: whom the worker picked (null: by the code, as every call before).
  askTo: null,
  // owr-s5-f2: not passed to the customer (null), as every call before.
  customerAskedAt: null,
  typeCode,
  ...extra,
})

describe('askOf — the ask the basket page shows', () => {
  it('the open ask (sent, seen, someone on it) wins over an answered one', () => {
    const calls = [row('call-open', 'ASK_OTHER', 'ON_THE_WAY', '2026-11-30T09:50:00.000Z'), row('call-done', 'ASK_LOGO', 'SOLVED', '2026-11-30T09:55:00.000Z')]
    expect(askOf(calls, NOW)).toMatchObject({ callId: 'call-open', typeCode: 'ASK_OTHER', state: 'ON_THE_WAY' })
  })

  it('with none open: the newest answered ask (state SOLVED), so the worker sees "Answered"', () => {
    // readCalls reads newest first
    const calls = [row('call-new', 'ASK_PATCH', 'SOLVED', '2026-11-30T09:40:00.000Z'), row('call-old', 'ASK_LOGO', 'SOLVED', '2026-11-30T09:00:00.000Z')]
    // owr-s5-f2 (pin moved; FLOOR finish audit row 3): + withCustomer (the office passed the ask to the customer)
    expect(askOf(calls, NOW)).toEqual({ callId: 'call-new', typeCode: 'ASK_PATCH', state: 'SOLVED', minutes: 20, escalated: false, spot: null, to: 'DESIGNER', withCustomer: false })
  })

  it('a cancelled ask shows nothing; a problem is never the ask', () => {
    expect(askOf([row('call-x', 'ASK_LOGO', 'CANCELLED', '2026-11-30T09:00:00.000Z')], NOW)).toBeNull()
    expect(askOf([row('call-p', 'DAMAGED', 'SENT', '2026-11-30T09:00:00.000Z'), row('call-q', 'PAPER', 'SOLVED', '2026-11-30T08:00:00.000Z')], NOW)).toBeNull()
    expect(askOf([], NOW)).toBeNull()
  })

  it('flagOf: minutes since it was told (never below 0), escalated, the place', () => {
    expect(flagOf(row('call-s', 'DAMAGED', 'SENT', '2026-11-30T09:57:30.000Z', { escalatedAt: new Date('2026-11-30T09:59:00.000Z'), spot: 4 }), NOW)).toEqual({ callId: 'call-s', typeCode: 'DAMAGED', state: 'SENT', minutes: 2, escalated: true, spot: 4, to: null, withCustomer: false })
    expect(flagOf(row('call-f', 'DAMAGED', 'SENT', '2026-11-30T10:05:00.000Z'), NOW).minutes).toBe(0)
  })

  it('owr-s5-15 (W-19 (2)): `to` is the person the worker picked; an old call (null) goes by its code; the locked basket\'s ask is the team leader\'s', () => {
    expect(flagOf(row('call-a', 'ASK_LOGO', 'SENT', '2026-11-30T09:59:00.000Z', { askTo: 'TEAM_LEADER' }), NOW).to).toBe('TEAM_LEADER')
    expect(flagOf(row('call-b', 'ASK_OTHER', 'SENT', '2026-11-30T09:59:00.000Z', { askTo: 'DESIGNER' }), NOW).to).toBe('DESIGNER')
    expect(flagOf(row('call-c', 'ASK_LOGO', 'SENT', '2026-11-30T09:59:00.000Z'), NOW).to).toBe('DESIGNER')
    expect(flagOf(row('call-d', 'ASK_ACCESS', 'SENT', '2026-11-30T09:59:00.000Z'), NOW).to).toBe('TEAM_LEADER')
    // owr-s5-f2 (FLOOR finish audit row 3; P fplus.js:50): an ask the office passed to the customer says so — the fact, never who did it.
    expect(flagOf(row('call-e', 'ASK_LOGO', 'ON_THE_WAY', '2026-11-30T09:59:00.000Z', { customerAskedAt: new Date('2026-11-30T10:00:00.000Z') }), NOW).withCustomer).toBe(true)
    expect(flagOf(row('call-g', 'ASK_LOGO', 'SENT', '2026-11-30T09:59:00.000Z'), NOW).withCustomer).toBe(false)
    expect(Object.keys(flagOf(row('call-h', 'ASK_LOGO', 'SENT', '2026-11-30T09:59:00.000Z', { customerAskedAt: new Date('2026-11-30T10:00:00.000Z') }), NOW))).not.toContain('customerAskedAt')
  })
})
