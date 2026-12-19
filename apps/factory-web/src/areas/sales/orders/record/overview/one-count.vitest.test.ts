import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { oneNumberOf, waitCountsOf } from '../../../../../lib/order-waits/model'
import type { OrderWait, OrderWaits } from '../../../../../lib/order-waits/schema'
import { waitingItemOf } from '../changes/waiting'
import { changesBadgeOf, changesMineOf, orderNumberOf, waitingCardOf, type WaitingRow } from './model'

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

describe('N14: the order page\'s ONE number — the Changes badge, the Asks & changes card and "Open" (orderNumberOf)', () => {
  const todo = ['NOT_PRINTED', 'LOST_PAGE', 'SHIP_HOW', 'SHIPMENT'].map((kind) => row(kind, { key: `P15:${kind}:todo`, group: 'todo' }))
  const rows = [row('BRAND_REQUEST', { sub: 'REQUEST', ref: { type: 'OrderChangeRequest', id: 'c1' }, mine: true }), ...todo]
  const waits: OrderWaits = { forYou: [wait('CHANGE_REQUEST', 'c1')], onOther: [wait('QUESTION', 'm6')] }
  it('on us 1, on the customer 1, still to do 4 → 1 (the header\'s "1 thing waits for you"; Still to do and Also open are no waits)', () => {
    const card = waitingCardOf(rows, null, waits)
    expect([card.onUs.length, card.onCustomer.length, card.todo.length + card.still.length]).toEqual([1, 1, 4])
    expect(changesBadgeOf(card)).toBe(6) // the card's own rows: only for an older read
    expect(orderNumberOf(waitCountsOf(waits), card)).toBe(1)
  })
  it('nothing for this reader: the waits on the other side; nothing waits: 0; an older read without waits: the card\'s rows', () => {
    const theirs: OrderWaits = { forYou: [], onOther: [wait('QUESTION', 'm6'), wait('PARTNER_TASK', 't4')] }
    expect(orderNumberOf(waitCountsOf(theirs), waitingCardOf(rows, null, theirs))).toBe(2)
    expect(orderNumberOf(waitCountsOf({ forYou: [], onOther: [] }), waitingCardOf(rows, null, { forYou: [], onOther: [] }))).toBe(0)
    expect(orderNumberOf(null, waitingCardOf(rows, null))).toBe(changesBadgeOf(waitingCardOf(rows, null)))
    expect(orderNumberOf(null, null)).toBeNull()
  })
  it('the badge, the card and "Open" all take it, so the card = the badge = Open', () => {
    const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(read('../view/OrderRecordView.tsx')).toContain('const changesCount = orderNumberOf(waitRows, waitingCard)')
    const card = read('../view/overview/RequestsCard.tsx')
    expect(card).toContain('const number = orderNumberOf(waits, card) ?? 0')
    expect(card).toContain('count: number,')
    expect(card).toContain("t('requests.changesCount', { count: number })")
    expect(card).not.toContain('changesBadgeOf')
    const where = read('../view/overview/WhereCard.tsx')
    expect(where).toContain("const open = waiting.status === 'ready' ? orderNumberOf(model.page?.waits.rows ? waitCountsOf(model.page.waits.rows) : null, waiting.card) : null")
    expect(where).not.toContain('changesBadgeOf')
  })
})

// Next round 2026-12-18 (B1, Owner Q3 = A): the office's rule ("for you, else the other side") is now THE helper of both doors (order-waits
// oneNumberOf): the portal's "Open", its Asks & changes card and both lists' chip use it too (portal/customer/orders/asks-count.vitest).
describe('next round B1 (Q3 = A): the office page number is the ONE helper of both doors', () => {
  it('orderNumberOf with waits = oneNumberOf: yours, else the other side, never their sum', () => {
    for (const counts of [{ forYou: 1, onOther: 4 }, { forYou: 0, onOther: 4 }, { forYou: 3, onOther: 0 }, { forYou: 0, onOther: 0 }]) expect(orderNumberOf(counts, null)).toBe(oneNumberOf(counts))
    expect(oneNumberOf({ forYou: 1, onOther: 4 })).toBe(1)
    expect(oneNumberOf({ forYou: 0, onOther: 4 })).toBe(4)
    expect(readFileSync(new URL('./model.ts', import.meta.url), 'utf8')).toContain('waits ? oneNumberOf(waits) : card ? changesBadgeOf(card) : null')
  })
})
