import { describe, expect, it } from 'vitest'
import type { OrderWait } from '../../../../../lib/order-waits/schema'
import { waitingItemOf } from '../changes/waiting'
import { changesBadgeOf, changesMineOf, waitingCardOf, type WaitingRow } from './model'

const wait = (kind: string, id: string): OrderWait => ({ kind, label: { it: kind, en: kind }, since: '2026-12-01T10:00:00.000Z', late: false, door: { to: 'TASK', id } })
const row = (kind: string, over: Partial<WaitingRow> = {}): WaitingRow => ({ key: `P1:${kind}:x`, kind, sub: null, ref: null, on: 'US', since: null, words: { kind: 'api', words: { it: kind, en: kind } }, door: { kind: 'none' }, place: 'REQUEST', ...over })

describe('N14 "One number everywhere": Asks & changes on the office page counts what the header counts', () => {
  const rows = [
    row('BRAND_REQUEST', { sub: 'REQUEST', ref: { type: 'OrderChangeRequest', id: 'c1' }, mine: true }),
    row('PAID_NOTICE', { key: 'P7:PAID_NOTICE:n2' }),
    row('RETURN', { key: 'P8:RETURN:r3', mine: true, door: { kind: 'go', tab: 'shipments', anchor: null } }),
    row('LINES_WAIT', { key: 'P12:LINES_WAIT:lines', on: 'BRAND' }),
    row('PARTNER_TASK', { ref: { type: 'PartnerTask', id: 't4' }, on: 'BRAND', task: { kind: 'ANSWER_MESSAGE', label: 'x' } }),
    row('NOT_PRINTED', { key: 'P15:NOT_PRINTED:print', group: 'todo' }),
    row('GATE', { place: 'DATE' }),
  ]
  const card = waitingCardOf(rows, null, { forYou: [wait('CHANGE_REQUEST', 'c1'), wait('PAYMENT_NOTICE', 'n2'), wait('REPROMISE_REFUSED', 'p5')], onOther: [wait('QUESTION', 'm6')] })
  it('the groups are the header\'s rows, with this page\'s own row where it has one; the rest is "also"', () => {
    expect(card.onUs.map((entry) => entry.kind)).toEqual(['BRAND_REQUEST', 'PAID_NOTICE', 'REPROMISE_REFUSED'])
    expect(card.also.map((entry) => entry.kind)).toEqual(['RETURN', 'LINES_WAIT'])
    expect(card.todo.map((entry) => entry.kind)).toEqual(['NOT_PRINTED'])
    expect(changesBadgeOf(card)).toBe(5) // 3 on us, 1 on the customer, 1 still to do — never the two under "also"
    expect(changesMineOf(card)).toBe(2)
  })
  it('a question from the floor is named: its own words and the window\'s door, not "an open task"', () => {
    expect(card.onCustomer.map((entry) => [entry.kind, entry.door.kind])).toEqual([['QUESTION', 'wait']])
    expect(waitingItemOf(card.onCustomer[0]!, { manage: true })).toMatchObject({ face: 'asked', mine: false })
    expect(waitingItemOf(card.onUs[2]!, { manage: true })).toMatchObject({ face: 'p', mine: true })
  })
  it('an older read without the header\'s list: the card as before', () => {
    const before = waitingCardOf(rows, null)
    expect([before.onUs.length, before.onCustomer.length, before.also]).toEqual([3, 2, []])
    expect(waitingCardOf([], null, { forYou: [], onOther: [] }).nothing).toBe(true)
  })
})
