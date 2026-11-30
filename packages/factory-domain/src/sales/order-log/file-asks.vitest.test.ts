import { describe, expect, it } from 'vitest'
import { buildOrderLog, valuesOf, type LogAuditRow } from './build'
import { CUSTOMER_ALLOWED_ACTIONS, FILE_ASK_ACTION, FILE_ASK_ANSWER_ACTION, FILE_ASK_WITHDRAW_ACTION, ORDER_LOG_ACTIONS, actionFaceOf } from './faces'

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
