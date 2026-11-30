import { describe, expect, it } from 'vitest'
import { buildOrderLog, valuesOf, type LogAuditRow } from './build'
import { CUSTOMER_ALLOWED_ACTIONS, CUSTOMER_OWN_ROWS_ONLY, FILE_ASK_ACCEPT_ACTION, FILE_ASK_ACTION, FILE_ASK_AGAIN_ACTION, FILE_ASK_ANSWER_ACTION, FILE_ASK_WITHDRAW_ACTION, ORDER_LOG_ACTIONS, actionFaceOf } from './faces'

/**
 * owr-s2-2 P10 (prototype files.js flog "File asked" / "File arrived" / "File ask cancelled"): the customer's ask for a file in the ONE
 * order log — its words and its keys, on the customer's ALLOW-list; the portal reads the answer's file name only when it may open the file.
 */

const P1 = '0190f0e2-5151-7000-8000-0000000000a1'
const FILE = '0190f0e2-5151-7000-8000-0000000000f1'
const audit = (id: string, action: string, audience: LogAuditRow['audience'], after: unknown): LogAuditRow => ({ id, at: '2026-11-30T09:00:00.000Z', audience, actorId: '0190f0e2-5151-7000-8000-0000000000e1', action, recordType: 'SalesOrder', recordId: '0190f0e2-5151-7000-8000-0000000000d1', before: null, after, reason: null })

describe('the three rows', () => {
  it('keys and allow-list: both doors read them', () => {
    expect(ORDER_LOG_ACTIONS).toEqual(expect.arrayContaining(['FILE_ASKED', 'FILE_ARRIVED', 'FILE_ASK_CANCELLED']))
    expect([FILE_ASK_ACTION, FILE_ASK_ANSWER_ACTION, FILE_ASK_WITHDRAW_ACTION].map((action) => actionFaceOf(action).key)).toEqual(['FILE_ASKED', 'FILE_ARRIVED', 'FILE_ASK_CANCELLED'])
    for (const action of [FILE_ASK_ACTION, FILE_ASK_ANSWER_ACTION, FILE_ASK_WITHDRAW_ACTION]) expect(CUSTOMER_ALLOWED_ACTIONS.has(action), action).toBe(true)
  })

  it('typed TEXT values of the named fields only: the words, then the file name', () => {
    expect(valuesOf({ action: FILE_ASK_ACTION, recordType: 'SalesOrder', before: null, after: { askId: 'x', what: 'Photos', secret: 'never' } })).toEqual({ from: null, to: { kind: 'TEXT', text: 'Photos' } })
    expect(valuesOf({ action: FILE_ASK_ANSWER_ACTION, recordType: 'SalesOrder', before: null, after: { what: 'Photos', fileName: 'suit.pdf', fileId: FILE } })).toEqual({ from: { kind: 'TEXT', text: 'Photos' }, to: { kind: 'TEXT', text: 'suit.pdf' } })
    expect(valuesOf({ action: FILE_ASK_WITHDRAW_ACTION, recordType: 'SalesOrder', before: null, after: { what: 'Photos' } })).toEqual({ from: { kind: 'TEXT', text: 'Photos' }, to: null })
  })

  it('WALL: the portal reads the answer\'s file name only when it may open the file; the factory is "The factory"', () => {
    const rows = [audit('0190f0e2-5151-7000-8000-000000000001', FILE_ASK_ANSWER_ACTION, 'OFFICE', { what: 'Photos', fileName: 'suit.pdf', fileId: FILE })]
    const base = { door: 'portal' as const, gate: { workerNamesOpen: false, viewerPartyId: P1 }, names: new Map([['0190f0e2-5151-7000-8000-0000000000e1', 'Made-up office person']]), actorParties: new Map<string, string>() }
    const hidden = buildOrderLog(rows, { ...base, visibleFileIds: new Set<string>() })
    expect(hidden[0]).toMatchObject({ action: 'FILE_ARRIVED', who: { face: 'THE_FACTORY', name: null }, from: { kind: 'TEXT', text: 'Photos' }, to: null })
    const shown = buildOrderLog(rows, { ...base, visibleFileIds: new Set([FILE]) })
    expect(shown[0]!.to).toEqual({ kind: 'TEXT', text: 'suit.pdf' })
    expect(JSON.stringify(shown)).not.toContain('Made-up office person')
  })
})

describe('owr-s2-9b: the customer\'s answer to the file that came (files.js:101-104 "File accepted" / "File asked again")', () => {
  it('keys, icons the log draws, and the allow-list: both doors read them (not own-rows-only: the customer\'s own act)', () => {
    expect(ORDER_LOG_ACTIONS).toEqual(expect.arrayContaining(['FILE_ACCEPTED', 'FILE_ASKED_AGAIN']))
    expect([FILE_ASK_ACCEPT_ACTION, FILE_ASK_AGAIN_ACTION].map((action) => actionFaceOf(action))).toEqual([{ key: 'FILE_ACCEPTED', icon: 'circle-check' }, { key: 'FILE_ASKED_AGAIN', icon: 'rotate-ccw' }])
    for (const action of [FILE_ASK_ACCEPT_ACTION, FILE_ASK_AGAIN_ACTION]) {
      expect(CUSTOMER_ALLOWED_ACTIONS.has(action), action).toBe(true)
      expect(CUSTOMER_OWN_ROWS_ONLY.has(action), action).toBe(false)
    }
  })

  it('typed TEXT values of the named fields only: the words, then the customer\'s why (never the file id or another field)', () => {
    expect(valuesOf({ action: FILE_ASK_ACCEPT_ACTION, recordType: 'SalesOrder', before: null, after: { askId: 'x', what: 'Mockup', fileId: FILE } })).toEqual({ from: { kind: 'TEXT', text: 'Mockup' }, to: null })
    expect(valuesOf({ action: FILE_ASK_AGAIN_ACTION, recordType: 'SalesOrder', before: null, after: { askId: 'x', nextAskId: 'y', what: 'Mockup', why: 'The logo is cut off', fileId: FILE, secret: 'never' } })).toEqual({ from: { kind: 'TEXT', text: 'Mockup' }, to: { kind: 'TEXT', text: 'The logo is cut off' } })
  })

  it('WALL: the portal reads its own customer\'s row with the words and the why', () => {
    const PORTAL_PERSON = '0190f0e2-5151-7000-8000-0000000000c1'
    const row: LogAuditRow = { ...audit('0190f0e2-5151-7000-8000-000000000002', FILE_ASK_AGAIN_ACTION, 'PARTNER', { what: 'Mockup', why: 'Cut off' }), actorId: PORTAL_PERSON }
    const portal = buildOrderLog([row], { door: 'portal' as const, gate: { workerNamesOpen: false, viewerPartyId: P1 }, names: new Map([[PORTAL_PERSON, 'Made-up buyer']]), actorParties: new Map([[PORTAL_PERSON, P1]]), visibleFileIds: new Set<string>() })
    expect(portal[0]).toMatchObject({ action: 'FILE_ASKED_AGAIN', from: { kind: 'TEXT', text: 'Mockup' }, to: { kind: 'TEXT', text: 'Cut off' } })
    // (The brand wall is the read's: an order log reads the rows of the reader's own orders only — portal-orders' log, its own pins.)
  })
})
