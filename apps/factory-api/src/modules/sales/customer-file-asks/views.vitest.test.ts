import { describe, expect, it } from 'vitest'
import { lateOf, portalViewOf, stateOf, type PortalAskRow, type PortalViewFacts } from './views'

/**
 * owr-s2-2 P10: the pure halves of the customer's asks for a file — the state, how late, and the portal's face (who asked from the
 * reader's side; the answer's file only when the portal may open it; never who in the office answered). The database halves:
 * portal.pg and office.pg beside this file. Written, run at the end run (the Owner's rule).
 */

const P1 = '0190f0e2-5151-7000-8000-0000000000a1'
const P2 = '0190f0e2-5151-7000-8000-0000000000a2'
const ME = '0190f0e2-5151-7000-8000-0000000000e1'
const MATE = '0190f0e2-5151-7000-8000-0000000000e2'
const STRANGER = '0190f0e2-5151-7000-8000-0000000000e3'
const FILE = '0190f0e2-5151-7000-8000-0000000000f1'

const row = (over: Partial<PortalAskRow> = {}): PortalAskRow => ({
  id: '0190f0e2-5151-7000-8000-0000000000c1',
  companyId: '0190f0e2-5151-7000-8000-0000000000b1',
  partyId: P1,
  recordType: 'SalesOrder',
  recordId: '0190f0e2-5151-7000-8000-0000000000d1',
  what: 'Photos of the finished suit',
  dueOn: new Date('2026-11-25T00:00:00.000Z'),
  askedById: ME,
  answeredFileId: null,
  answeredAt: null,
  withdrawnAt: null,
  version: 1,
  createdAt: new Date('2026-11-20T09:00:00.000Z'),
  // owr-s2-9b: the round columns (a first round, neither accepted nor asked again)
  acceptedAt: null,
  acceptedById: null,
  askedAgainAt: null,
  askedAgainWhy: null,
  rounds: 1,
  ...over,
})

const facts = (over: Partial<PortalViewFacts> = {}): PortalViewFacts => ({
  readerId: ME,
  partyId: P1,
  people: new Map([
    [ME, { displayName: 'Made-up Bea', audience: 'PARTNER', partyId: P1 }],
    [MATE, { displayName: 'Made-up Dora', audience: 'PARTNER', partyId: P1 }],
    [STRANGER, { displayName: 'Made-up Quinn', audience: 'PARTNER', partyId: P2 }],
  ]),
  files: new Map([[FILE, 'Made-up finished suit.pdf']]),
  mayWithdraw: true,
  whys: new Map(), // owr-s2-9b: no later round here
  today: '2026-11-30',
  ...over,
})

describe('stateOf and lateOf', () => {
  it('OPEN → ARRIVED (answered) | WITHDRAWN; late only while open', () => {
    expect(stateOf(row())).toBe('OPEN')
    expect(stateOf(row({ answeredAt: new Date() }))).toBe('ARRIVED')
    expect(stateOf(row({ withdrawnAt: new Date() }))).toBe('WITHDRAWN')
    expect(lateOf(row(), '2026-11-30')).toBe(5)
    expect(lateOf(row({ dueOn: null }), '2026-11-30')).toBe(0)
    expect(lateOf(row({ answeredAt: new Date() }), '2026-11-30')).toBe(0)
  })
})

describe('portalViewOf', () => {
  it('YOU for the reader, a COLLEAGUE of the customer by name; an open ask may be withdrawn', () => {
    expect(portalViewOf(row(), facts())).toMatchObject({ askedBy: { who: 'YOU', name: 'Made-up Bea' }, state: 'OPEN', lateDays: 5, dueOn: '2026-11-25', may: { withdraw: true }, answered: null })
    expect(portalViewOf(row({ askedById: MATE }), facts()).askedBy).toEqual({ who: 'COLLEAGUE', name: 'Made-up Dora' })
  })

  it('WALL: a person of another customer is never named; the answer\'s file only when the portal may open it; no office person', () => {
    expect(portalViewOf(row({ askedById: STRANGER }), facts()).askedBy).toEqual({ who: 'COLLEAGUE', name: null })
    const arrived = row({ answeredFileId: FILE, answeredAt: new Date('2026-11-29T10:00:00.000Z') })
    expect(portalViewOf(arrived, facts()).answered).toEqual({ at: '2026-11-29T10:00:00.000Z', file: { id: FILE, name: 'Made-up finished suit.pdf' } })
    expect(portalViewOf(arrived, facts({ files: new Map() })).answered).toEqual({ at: '2026-11-29T10:00:00.000Z', file: null })
    expect(portalViewOf(arrived, facts()).may.withdraw).toBe(false)
    expect(JSON.stringify(portalViewOf(arrived, facts()))).not.toMatch(/answeredById|office/i)
  })
})
