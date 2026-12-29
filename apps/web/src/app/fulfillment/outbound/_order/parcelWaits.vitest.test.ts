/**
 * The parcel waits (the buyer was asked, or somebody holds the order): what each Outbound screen says about it, and which
 * button it offers. The server refuses the same steps; these are the words before the press. Invented orders only.
 */
import { describe, expect, it } from 'vitest'
import { orderBlockers, nextAction, orderWindow, type OrderWindowInput } from '@nexus/shared/outbound-order-window'
import { nextParcel } from '../_pack/autoNext'
import { printHeld } from '../_pack/packModel'
import { waitingWords, type PickListAnswer } from '../_pick/pickModel'
import { rowActionsOf, stockDetailOf } from '../_queue/queueColumns'
import { skipWords } from '../_queue/queueModel'
import { buyHeldReason, buyLeftOutWords, buyPlan, waitHeld, type ShipRow } from '../shipments/_ship/shipmentsModel'
import { stageSteps } from '../shipments/_ship/stageModel'
import { waitChoices } from './orderModalModel'
import { refusalBanner } from './refusals'
import { heroOf, type WindowOrder } from './windowModel'

const NOW = new Date('2026-12-24T10:00:00.000Z')
const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString()
const WAIT = { until: at(24), reason: 'We asked the buyer if the size is right' }
const order = (over: Partial<WindowOrder> = {}) => ({
  id: 'o1', channel: 'SHOPIFY', marketplace: 'IT', channelOrderId: 'TEST-1', status: 'PROCESSING', customerName: 'Prova Persona', shipByDate: at(26), deliveredAt: null, cancelledAt: null, isPrime: null, totalPrice: 20, currencyCode: 'EUR',
  items: [{ sku: 'TEST-M', quantity: 1 }], shipments: [], ...over,
}) as WindowOrder

describe('the order window', () => {
  const input = (over: Partial<OrderWindowInput['order']> = {}, status = 'PACKED'): OrderWindowInput => ({
    now: NOW, channelName: 'Shopify', stock: null, linesWithoutHs: [], uploads: [],
    order: { status: 'PROCESSING', cancelledAt: null, purchaseDate: null, paidAt: null, deliveredAt: null, shipSnoozedUntil: new Date(WAIT.until), shipSnoozedByName: 'Prova', shipToCountry: 'IT', wait: { until: new Date(WAIT.until), reason: WAIT.reason }, ...over },
    parcels: [{ id: 's1', status, carrierCode: 'SENDCLOUD', trackingNumber: null, createdAt: NOW, packedAt: NOW, labelPrintedAt: null, shippedAt: null, deliveredAt: null, heldAt: null, heldReason: null, voidUnconfirmed: false, firstScanAt: null, lastScanAt: null }],
  })
  it('the wait stands before everything else, with a parcel too; its step is Release, never "Buy label"', () => {
    const blockers = orderBlockers(input())
    expect(blockers[0]).toMatchObject({ kind: 'waits', words: WAIT.reason })
    expect(nextAction(input(), blockers)).toMatchObject({ kind: 'end_wait', label: 'Release' })
    expect(orderWindow(input())).toMatchObject({ wait: { until: WAIT.until, reason: WAIT.reason, byName: 'Prova' }, snooze: null })
  })
  it('a parcel that left is not held any more; a plain snooze stays a snooze', () => {
    expect(orderBlockers(input({}, 'SHIPPED')).some((b) => b.kind === 'waits')).toBe(false)
    expect(orderWindow(input({ wait: null }))).toMatchObject({ wait: null, snooze: { until: WAIT.until } })
  })
  it('the hero says why and until when', () => {
    const hero = heroOf(order({ wait: { ...WAIT, byName: null }, blockers: [{ kind: 'waits', words: WAIT.reason, tab: 'overview', shipmentId: null, since: null }] }), { now: NOW.getTime(), channel: 'Shopify' })
    expect(hero).toMatchObject({ action: { kind: 'end_wait' }, label: 'Release', icon: 'pause' })
    expect(hero.title).toMatch(/^The parcel waits until /)
    expect(hero.desc).toContain('We asked the buyer if the size is right. Nobody can print its label before that.')
  })
  it('🔴 a late order that somebody holds until Release: who and why, no time, and no promise that it ships by itself', () => {
    const held = orderWindow(input({ shipSnoozedUntil: null, wait: { until: null, reason: 'Wait for stock' } }))
    expect(held).toMatchObject({ wait: { until: null, reason: 'Wait for stock', byName: 'Prova' }, snooze: null, nextAction: { kind: 'end_wait', label: 'Release' } })
    const hero = heroOf(order({ wait: held.wait, blockers: held.blockers }), { now: NOW.getTime(), channel: 'Shopify' })
    expect(hero).toMatchObject({ title: 'Prova holds this order', action: { kind: 'end_wait' }, label: 'Release', icon: 'pause' })
    expect(hero.desc).toMatch(/^Wait for stock\. No parcel and no label until somebody releases it/)
    expect(hero.desc).not.toContain('ships as ordered')
    // The row of the ship queue: the reason, and its Release.
    const queued = { stockState: 'READY' as const, snoozedUntil: null, shortLines: [], shortUnits: 0, wait: { kind: 'UNTIL_RELEASED', reason: 'Wait for stock' } }
    expect([stockDetailOf(queued), rowActionsOf(queued, 'snoozed')]).toEqual(['Held: Wait for stock', { create: false, partShip: false, wake: true, release: false }])
  })
  it('"Let the parcel wait…": the longest end is 2 hours before ship-by; a shorter one only when it fits', () => {
    expect(waitChoices(at(26), NOW).map((c) => c.id)).toEqual(['latest', '4h', 'tomorrow'])
    expect(waitChoices(at(26), NOW)[0].until).toBe(at(24))
    expect(waitChoices(at(5), NOW).map((c) => c.id)).toEqual(['latest'])
    expect(waitChoices(at(2), NOW)).toEqual([])
    expect(waitChoices(null, NOW)).toEqual([])
  })
  it('a refused step shows the server\'s sentence', () => {
    expect(refusalBanner(409, { code: 'ORDER_WAITS', error: 'This parcel waits until Fri.' })).toMatchObject({ tone: 'warning', title: 'The parcel waits', desc: 'This parcel waits until Fri.' })
  })
})

describe('a cancel is asked at the channel: the parcel stands still without an end time', () => {
  const CANCEL = { state: 'ASKED' as const, reason: 'A cancel of this order is asked at the channel, and the answer is not there yet' }
  const input = (state: 'ASKED' | 'NOT_SURE'): OrderWindowInput => ({
    now: NOW, channelName: 'Amazon', stock: null, linesWithoutHs: [], uploads: [], parcels: [],
    order: { status: 'PROCESSING', cancelledAt: null, purchaseDate: null, paidAt: null, deliveredAt: null, shipSnoozedUntil: null, shipSnoozedByName: null, shipToCountry: 'IT', cancel: { ...CANCEL, state } },
  })
  const hero = (state: 'ASKED' | 'NOT_SURE') => { const view = orderWindow(input(state)); return heroOf(order({ channel: 'AMAZON', cancel: view.cancel, blockers: view.blockers, nextAction: view.nextAction }), { now: NOW.getTime(), channel: 'Amazon' }) }
  it('asked: it says so first, and there is nothing to press; not sure: a person says what the channel shows', () => {
    expect(hero('ASKED')).toMatchObject({ title: 'Amazon works on the cancel', action: null, label: null, desc: expect.stringMatching(/^Do not ship it/) })
    expect(orderWindow(input('ASKED')).nextAction).toBeNull()
    expect(hero('NOT_SURE')).toMatchObject({ title: 'Not sure if Amazon cancelled it', action: { kind: 'settle_cancel' }, label: 'Say what you saw' })
  })
  it('the lists: no Release, no label, and the reason without a made-up time', () => {
    const queued = { stockState: 'READY' as const, snoozedUntil: null, shortLines: [], shortUnits: 0, wait: { kind: 'CANCEL', reason: CANCEL.reason } }
    expect(rowActionsOf(queued, 'snoozed')).toEqual({ create: false, partShip: false, wake: false, release: false })
    expect(stockDetailOf(queued)).toBe(`Stands still: ${CANCEL.reason}`)
    expect(waitHeld({ wait: { until: null, reason: CANCEL.reason } } as ShipRow)).toBe(`Do not ship it. ${CANCEL.reason}`)
    expect(printHeld({ canManage: true, wait: { until: null, reason: CANCEL.reason } } as never)).toMatch(/^Do not ship it/)
  })
  it('the menu holds "Cancel" with the reason while one is open; every channel\'s answer has its words', () => {
    expect(refusalBanner(409, { code: 'AMAZON_REFUSED', error: 'Amazon refused the cancel: No.' }, { channel: 'Amazon' })).toMatchObject({ title: 'The order is not cancelled', desc: 'Amazon refused the cancel: No.' })
    expect(refusalBanner(409, { code: 'SHOPIFY_NOT_SURE' }, { channel: 'Shopify' })).toMatchObject({ tone: 'danger', title: 'Not sure whether Shopify cancelled it' })
    expect(refusalBanner(409, { code: 'CANCEL_OPEN', error: 'Do not ship it.' })).toMatchObject({ title: 'Do not ship this parcel' })
  })
})

describe('the lists and the pack station', () => {
  const row = (over: Partial<ShipRow> = {}) => ({ id: 's1', orderId: 'o1', status: 'PACKED', carrierCode: 'SENDCLOUD', createdAt: at(-5), packedAt: at(-2), items: [{ sku: 'TEST-M', quantity: 1 }], ...over }) as ShipRow
  it('Ship queue: Release alone, with the reason; a snoozed order keeps Create and Wake', () => {
    const queued = { stockState: 'READY' as const, snoozedUntil: WAIT.until, shortLines: [], shortUnits: 0 }
    expect(rowActionsOf({ ...queued, wait: { kind: 'SIZE_CHECK', reason: WAIT.reason } }, 'snoozed')).toEqual({ create: false, partShip: false, wake: true, release: false })
    expect(rowActionsOf(queued, 'snoozed')).toMatchObject({ create: true, wake: true })
    expect(stockDetailOf({ ...queued, wait: { kind: 'SIZE_CHECK', reason: WAIT.reason } })).toMatch(/^Waits until .*: We asked the buyer/)
    expect(stockDetailOf({ ...queued, wait: { kind: 'HOLD', reason: 'Check the buyer' } })).toMatch(/^Held until .*: Check the buyer$/)
    expect(skipWords({ orderId: 'o1', reason: 'WAITS', detail: 'Its parcel waits.' })).toBe('o1 was left alone — Its parcel waits.')
  })
  it('Shipments: no price buys its label, alone or in a bulk run, and the row says why', () => {
    const rate = { state: 'read' as const, rate: { shipmentId: 's1', source: 'SENDCLOUD', carrier: 'brt', serviceName: 'Test', priceEur: 5 } } as never
    expect(waitHeld(row({ wait: WAIT }))).toMatch(/^The parcel waits until .*Open the order to release it$/)
    expect(waitHeld(row())).toBeNull()
    const plan = buyPlan([row({ wait: WAIT }), row({ id: 's2' })], new Set(['s1', 's2']), { s1: rate, s2: rate }, {})
    expect(plan).toMatchObject({ waits: 1, items: [{ id: 's2' }] })
    expect(buyLeftOutWords(plan)).toBe('Leaves out 1 that waits')
    expect(buyHeldReason(buyPlan([row({ wait: WAIT })], new Set(['s1']), { s1: rate }, {}))).toBe('The ticked parcels wait: release their orders first')
    expect(stageSteps(row({ wait: WAIT }), NOW).find((s) => s.current)).toMatchObject({ since: 'waits 24 h more', late: null })
  })
  it('Pack station: "Print label" says it first; nobody is sent to such a parcel by itself', () => {
    const base = { status: 'PICKED', items: [{ id: 'i', sku: 'TEST-M', quantity: 1, productId: null }], counts: {}, weight: '', busy: false, canManage: true, rate: undefined, customs: null, customsError: null, unrecorded: null }
    expect(printHeld({ ...base, wait: WAIT })).toMatch(/^The parcel waits until .*: release it first$/)
    expect(printHeld(base)).toBe('1 unit to scan first')
    const picked = (id: string, over = {}) => ({ shipmentId: id, status: 'PICKED', orderId: id, orderRef: id, createdAt: at(-9), pickedAt: at(-8), items: [], totalUnits: 1, ...over })
    const list = { warehouses: [{ warehouseId: 'w', code: 'W', name: 'W', shipmentCount: 2, shipments: [picked('waits', { waits: WAIT }), picked('free')] }], totals: { warehouses: 1, shipments: 2, items: 0, units: 2 } } as unknown as PickListAnswer
    expect(nextParcel(list, 'other')).toMatchObject({ state: 'found', row: { id: 'free' } })
  })
  it('Pick list: says how many are not in it', () => {
    expect(waitingWords({ waiting: 1 })).toBe('1 parcel waits and is not in this list')
    expect(waitingWords({ waiting: 3 })).toBe('3 parcels wait and are not in this list')
    expect(waitingWords({})).toBeNull()
  })
})

describe('a blocked buyer: every screen says who blocked them and offers "Ship anyway"', () => {
  const BLOCK = { reason: 'This buyer is blocked by Prova Titolare, on 24 Dec 2026' }
  const input = (status: string | null): OrderWindowInput => ({
    now: NOW, channelName: 'Shopify', stock: null, linesWithoutHs: [], uploads: [],
    order: { status: 'PROCESSING', cancelledAt: null, purchaseDate: null, paidAt: null, deliveredAt: null, shipSnoozedUntil: null, shipSnoozedByName: null, shipToCountry: 'IT', block: BLOCK },
    parcels: status ? [{ id: 's1', status, carrierCode: 'SENDCLOUD', trackingNumber: null, createdAt: NOW, packedAt: NOW, labelPrintedAt: null, shippedAt: null, deliveredAt: null, heldAt: null, heldReason: null, voidUnconfirmed: false, firstScanAt: null, lastScanAt: null }] : [],
  })
  it('the order window: the name and the day, and one button', () => {
    const view = orderWindow(input('PACKED'))
    expect(view.nextAction).toMatchObject({ kind: 'end_wait', label: 'Ship anyway' })
    const hero = heroOf({ ...order(), ...view } as unknown as WindowOrder, { now: NOW.getTime(), channel: 'Shopify' })
    expect(hero).toMatchObject({ title: BLOCK.reason, label: 'Ship anyway', action: { kind: 'ship_anyway' } })
    expect(orderBlockers(input(null))[0]).toMatchObject({ kind: 'buyer_blocked' })
  })
  it('a printed label goes: nothing is said about the block then', () => {
    expect(orderWindow(input('LABEL_PRINTED')).nextAction).toMatchObject({ kind: 'mark_shipped' })
    expect(orderWindow(input('SHIPPED')).blockers.map((b) => b.kind)).not.toContain('buyer_blocked')
  })
  it('the label buttons are grey with the reason', () => {
    expect(printHeld({ canManage: true, wait: { until: null, reason: BLOCK.reason, blocked: true } } as never)).toBe(`Do not ship it. ${BLOCK.reason}`)
  })
  it('a refused label says what to do', () => {
    expect(refusalBanner(409, { code: 'BUYER_BLOCKED', error: `${BLOCK.reason}. Cancel the order, or press “Ship anyway” in the order.` })).toMatchObject({ title: 'You do not ship to this buyer', reload: true })
    expect(skipWords({ orderId: 'o1', reason: 'BLOCKED', detail: `${BLOCK.reason}.` })).toContain(BLOCK.reason)
  })
})
