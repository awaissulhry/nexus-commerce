/** The words of the lists, the order window and the buyer window. */
import { describe, expect, it } from 'vitest'
import type { Need } from '@nexus/shared/order-needs'
import type { OrderMoney, OrderRow, WindowActions } from '@nexus/shared/orders'
import { sinceWords, stateOf } from '../_buyers/words'
import { boughtWords, dueOf, keptWords, moreLinesWords, mustShip, otherLines, pieceWords, placeWords, profitOf, reviewWords, rowHas, shipsWords, totalInWindow, totalWords } from '../_lib/words'
import { wentQuestion, wentWords } from '../../fulfillment/outbound/_order/CancelAnswer'
import { dropHint, hintOf, leaveHint, orderAddress, orderTabOf } from './orderTabs'
import { beforeWords, betweenWords, moneyLines, needWords, noMoneyWords, shownActions, wantedSize } from './windowWords'

const NOW = new Date('2027-01-07T08:12:00Z')
const need = (over: Partial<Need>): Need => ({ kind: 'NO_STOCK', chip: 'stock', turn: 'YOU', tone: 'warning', title: 'Size 43 is not here', short: 'Here 0', verbs: [], ...over }) as Need
const money = (over: Partial<OrderMoney> = {}): OrderMoney => ({ paid: 16_990, vat: 3_064, vatPercent: 22, sales: 13_926, refunds: 0, paidBack: 0, fees: 2_549, feesSure: false, shipping: 590, shippingSure: true, goods: 6_140, returnLabels: 0, goodsSure: true, byAmazon: false, profit: 4_647, why: [], ...over }) as OrderMoney
const row = (over: Partial<OrderRow> = {}): OrderRow => ({ number: '27-1', buyer: 'schrauber_77', city: 'Kassel', country: 'DE', buyerOrders: 1, shipBy: null, lines: [{ name: 'Track Boots', sku: 'RV-TRACK-43', orderedSku: null, size: '43', colour: 'Black', quantity: 1 }], ...over }) as OrderRow

describe('a row', () => {
  it('when, where, how many, who ships', () => {
    expect([boughtWords('2027-01-07T06:58:00Z', NOW), boughtWords('2027-01-06T17:02:00Z', NOW), boughtWords('2026-11-03T10:00:00Z', NOW), boughtWords(null, NOW)]).toEqual(['Today 07:58', 'Wed 18:02', '3 Nov 2026', 'Not known'])
    expect([placeWords(row()), placeWords(row({ buyerOrders: 4 })), placeWords(row({ city: null, country: null }))]).toEqual(['Kassel · Germany', 'Kassel · 4 orders', ''])
    expect([pieceWords({ size: '43', quantity: 1 }), pieceWords({ size: null, quantity: 2 })]).toEqual(['43 × 1', '× 2'])
    // Nobody asked = no good news, and the reason stands in the words.
    const asked = (...outcomes: string[]) => reviewWords({ results: outcomes.map((outcome) => ({ outcome, words: outcome === 'held' ? 'It has no buyer e-mail.' : 'Sending is off.' })) })
    expect([asked('sent', 'sent', 'waiting'), asked('held', 'not_sent', 'held'), asked('waiting'), reviewWords({ words: 'Nothing to ask' })]).toEqual([
      { good: '2 buyers asked for a review, 1 waits to be sent.', bad: null }, { good: null, bad: '3 buyers not asked: It has no buyer e-mail. Sending is off.' }, { good: '1 request waits to be sent.', bad: null }, { good: null, bad: 'Nothing to ask' },
    ])
    // The other products of the order are never dropped without a word.
    const line = (name: string, size: string | null, colour: string | null = null) => ({ name, size, colour, quantity: 1 }) as never
    expect([otherLines({ lines: [line('Boots', '43'), line('Gloves', 'L', 'Black')], moreLines: 2 }), moreLinesWords({ lines: [line('Boots', '43'), line('Gloves', 'L')], moreLines: 2 }), moreLinesWords({ lines: [line('Boots', '43')], moreLines: 0 }), moreLinesWords({ lines: [], moreLines: 0 })])
      .toEqual(['Gloves · Black, L × 1; 2 more in the order', '+3 more', null, null])
    expect([shipsWords({ ships: 'AMAZON', tracking: null }), shipsWords({ ships: 'US', tracking: { number: '1', carrier: 'DHL', url: null } } as never), shipsWords({ ships: 'US', tracking: null })]).toEqual(['Amazon', 'We · DHL', 'We'])
  })
  it('the clock: how long is left, and "late" only after the hour', () => {
    const due = (at: string) => dueOf(row({ shipBy: { at, words: 'today 17:00', tone: 'danger' } }), NOW)!
    expect(due('2027-01-07T16:00:00Z')).toMatchObject({ words: 'Today 17:00', late: false, left: '7 h 48 min left' })
    expect(due('2027-01-07T08:00:00Z')).toMatchObject({ late: true, left: null })
    expect(due('2027-01-12T08:00:00Z').left).toBeNull()
  })
  it('🔴 an Amazon order whose price is held back is never "€0.00"; a swap at nothing is', () => {
    const total = { amount: 0, currency: 'EUR' }
    expect(totalWords({ total, channel: 'AMAZON', state: 'PENDING' })).toBe('No price yet')
    expect(totalInWindow({ total, channel: 'AMAZON', state: 'PENDING' })).toBe('Awaiting payment')
    expect([totalWords({ total, channel: 'AMAZON', state: 'CANCELLED' }), totalInWindow({ total, channel: 'AMAZON', state: 'CANCELLED' })]).toEqual(['No price', 'No price'])
    expect(totalWords({ total, channel: 'SHOPIFY', state: 'NOT_PAID' })).toBe('No price yet')
    expect(totalWords({ total, channel: 'SHOPIFY', state: 'TO_SHIP' })).toBe('€0.00')
    expect(totalWords({ total: { amount: 12.5, currency: 'EUR' }, channel: 'AMAZON', state: 'TO_SHIP' })).toBe('€12.50')
  })
  it('🔴 the trash asks first only for an order that still has to leave from here', () => {
    expect([mustShip({ ships: 'US', state: 'TO_SHIP' }), mustShip({ ships: 'US', state: 'LABEL_READY' }), mustShip({ ships: 'US', state: 'SHIPPED' }), mustShip({ ships: 'US', state: 'CANCELLED' }), mustShip({ ships: 'AMAZON', state: 'PENDING' }), mustShip({})]).toEqual([true, true, false, false, false, false])
  })
  it('🔴 an order that must stay is named with its day; it was called "0 orders deleted for good"', () => {
    const one = { channelOrderId: 'N-1', until: '2033-12-21T10:00:00Z', reason: 'Orders must stay at least 7 years. This one stays until 21 Dec 2033.' }
    expect([keptWords(undefined), keptWords([])]).toEqual([null, null])
    expect(keptWords([one])).toBe('Order N-1 stays. Orders must stay at least 7 years. This one stays until 21 Dec 2033.')
    expect(keptWords([one, { ...one, until: '2031-02-03T10:00:00Z' }])).toBe('2 orders stay: orders must stay at least 7 years. The first can go on 3 Feb 2031.')
    expect(keptWords([one, { ...one, until: '2037-02-03T10:00:00Z', paper: true }])).toBe('2 orders stay: orders must stay at least 7 years, with an invoice or a credit note 11. The first can go on 21 Dec 2033.')
  })
  it('the label of a return stands in the sum only when there was one', () => {
    const labels = (cents: number) => moneyLines(money({ returnLabels: cents }), 'Shopify', null).lines.filter((l) => l.label === 'Return labels')
    expect([labels(0), labels(590)]).toEqual([[], [{ label: 'Return labels', value: '−€5.90' }]])
  })
  it('🔴 the question after a cancel that came too late: a tick only for pieces that can be taken out, and what a person must count', () => {
    expect(wentQuestion({ part: false, pieces: 2, shared: 0 })).toEqual({ tick: '2 pieces came back into stock at the cancel. Take them out again?', note: null })
    expect(wentQuestion({ part: false, pieces: 0, shared: 1 })).toEqual({ tick: null, note: '1 piece stands in stock you share with another business. Count it by hand.' })
    expect(wentQuestion({ part: true, pieces: 0, shared: 0 }).tick).toBeNull()
    expect(wentWords({ part: false, took: 2, look: 0 })).toBe('The order is shipped now. 2 pieces left the stock.')
    expect(wentWords({ part: false, took: 0, look: 1 })).toBe('The order is shipped now. Count 1 piece by hand.')
    expect(wentWords({ part: true, took: 0, look: 0 })).toBe('The order is partly shipped now.')
  })
  it('lines of 200 and a total of 195: the words between them', () => {
    const say = (between: { discount: number; shipping: number; other: number } | null, amount = 195) => betweenWords({ between, row: { total: { amount, currency: 'EUR' } } } as never)
    expect(say({ discount: 2_000, shipping: 1_500, other: 0 })).toBe('Less €20.00 discount, plus €15.00 shipping. The buyer paid €195.00.')
    expect([say({ discount: 0, shipping: 0, other: 0 }), say(null)]).toEqual([null, null])
  })
  it('🔴 no profit: the true reason', () => {
    const say = (over: object) => noMoneyWords({ state: 'TO_SHIP', channel: 'SHOPIFY', total: { amount: 150, currency: 'CHF' }, ...over } as never)
    expect(say({})).toContain('no exchange rate for CHF')
    expect(say({ total: { amount: 0, currency: 'EUR' } })).toBe('The buyer paid nothing for it: a swap or a gift.')
    expect(say({ channel: 'AMAZON', total: { amount: 0, currency: 'EUR' } })).toBe('The channel has not said the final price yet.')
    expect(say({ state: 'CANCELLED' })).toContain('it brought nothing')
  })
  it('🔴 a cancelled order whose label stays paid cost the label, and says how much', () => {
    const say = (paidLabel: { labels: number; cents: number | null; open: number } | null) => noMoneyWords({ state: 'CANCELLED', channel: 'SHOPIFY', total: { amount: 122, currency: 'EUR' } } as never, paidLabel)
    expect(say(null)).toBe('The order is cancelled: it brought nothing.')
    expect(say({ labels: 1, cents: 590, open: 0 })).toBe('The order is cancelled. It brought nothing and cost €5.90: the label stays paid.')
    expect(say({ labels: 2, cents: 1000, open: 0 })).toBe('The order is cancelled. It brought nothing and cost €10.00: 2 labels stay paid.')
    // A price nobody knows is never €0.00.
    expect(say({ labels: 1, cents: 590, open: 1 })).toBe('The order is cancelled. It brought nothing and cost €5.90: the label stays paid. The carrier has not said yet if it gives the money back.')
    expect(say({ labels: 1, cents: null, open: 0 })).toBe('The order is cancelled. It brought nothing, and the label stays paid. Nexus does not know what it cost.')
  })
  it('🔴 a profit nobody knows is never 0, and says why', () => {
    expect(profitOf(money({ profit: null, why: ['No cost stored'] }))).toEqual({ words: 'Not known', why: 'No cost stored', minus: false })
    expect([profitOf(undefined), profitOf(null)!.words, profitOf(money({ profit: -120 }))]).toMatchObject([null, 'Not known', { words: '−€1.20', minus: true }])
  })
  it('the search looks at number, buyer, product and SKU', () => { expect(['27-1', 'SCHRAUBER', 'track', 'rv-track', '', 'jacket'].map((w) => rowHas(row(), w))).toEqual([true, true, true, true, true, false]) })
})

describe('the window', () => {
  it('money from what the buyer paid down to the profit; "about" where nobody said the last word', () => {
    const { lines, profit } = moneyLines(money(), 'Amazon', 'BRT')
    expect(lines.map((l) => `${l.label} ${l.value}`)).toEqual(['The buyer paid €169.90', 'VAT 22 % −€30.64', 'Amazon fee (about) −€25.49', 'Label BRT −€5.90', 'Cost of the product −€61.40'])
    expect(profit.value).toBe('€46.47')
    expect(moneyLines(money({ goods: null, byAmazon: true }), 'Amazon', null).lines.map((l) => l.label)).toEqual(['The buyer paid', 'VAT 22 %', 'Amazon fee (about)', 'Cost of the product'])
  })
  it('the headline says the first reason and the next one', () => {
    expect(needWords([need({}), need({ title: 'Marco asks when it leaves' })])).toBe('Here 0. Also: marco asks when it leaves.')
    expect([needWords([]), wantedSize([need({ kind: 'WANTS_SIZE', verbs: [{ id: 'change_size', label: 'Change size', about: 'L' }] })]), wantedSize([need({})])]).toEqual(['', 'L', null])
    expect([beforeWords({ otherOrders: 0, otherReturns: 0 }), beforeWords({ otherOrders: 2, otherReturns: 1 }), beforeWords({ otherOrders: null, otherReturns: null })]).toEqual(['First order', '2 orders, 1 sent back', 'Not known'])
  })
  it('🔴 every action shows, a grey one too; "Release" takes the place of "Hold", "Ship anyway" comes only for a blocked buyer', () => {
    const actions = (over: Partial<WindowActions> = {}) => ({ ...Object.fromEntries(['hold', 'change_size', 'address', 'cancel', 'refund', 'return', 'invoice', 'write'].map((id) => [id, { held: 'no' }])), release: { held: 'Nothing holds it' }, ship_anyway: { held: 'Not blocked' }, ...over }) as WindowActions
    expect(shownActions(actions())).toEqual(['hold', 'change_size', 'address', 'cancel', 'refund', 'return', 'invoice', 'write'])
    expect(shownActions(actions({ release: { held: null }, ship_anyway: { held: null } })).slice(0, 2)).toEqual(['release', 'ship_anyway'])
  })
  it('the tab names of the older windows and of the old order page still open the right tab; a hint works once', () => {
    expect(['customs', 'activity', 'fiscal', 'shipments', 'messages', 'x', null].map((t) => orderTabOf(t))).toEqual(['parcels', 'history', 'money', 'parcels', 'messages', 'overview', 'overview'])
    expect(orderTabOf(null, 'parcel-1')).toBe('parcels')
    expect([orderAddress('a b'), orderAddress('o1', 'money')]).toEqual(['/orders/all?order=a%20b', '/orders/all?order=o1&section=money'])
    leaveHint('o1', { step: 'keep' })
    expect([hintOf('o1'), hintOf('o1')]).toEqual([{ step: 'keep' }, { step: 'keep' }])
    dropHint('o1')
    expect(hintOf('o1')).toBeNull()
  })
})

describe('a buyer', () => {
  const buyer = { decision: null, taxMissing: [], taxOrder: null, why: [], returns: 0, orders: 1 }
  it('🔴 a block names who and when; an old mark is no block', () => {
    expect(stateOf(buyer)).toBeNull()
    expect(stateOf({ ...buyer, decision: { id: 'BLOCKED', words: 'This buyer is blocked by M. Prova, on 24 Dec 2026', tone: 'danger' } })).toMatchObject({ words: 'Blocked', why: 'By M. Prova, on 24 Dec 2026' })
    expect(stateOf({ ...buyer, decision: { id: 'OLD_MARK', words: 'Marked Rejected in the past. Nobody noted by whom', tone: 'warning' } })).toMatchObject({ words: 'Check', tone: 'warning' })
    expect(stateOf({ ...buyer, taxMissing: ['partitaIva'], taxOrder: { id: 'o', number: '#1481', total: { amount: 609, currency: 'EUR' } } })!.why).toBe('The invoice of #1481 waits')
  })
  it('since when', () => { expect([sinceWords({ orders: 1, firstOrderAt: '2027-01-02T10:00:00Z' }, NOW), sinceWords({ orders: 6, firstOrderAt: '2025-09-02T10:00:00Z' }, NOW)]).toEqual(['New', 'Since Sep 2025']) })
})
