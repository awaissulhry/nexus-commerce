import { describe, expect, it } from 'vitest'
import { pegMaterial, type DemandPart } from '../mrp/net'
import { coverOf, coverShares, freeOf, missingOf, shortPartsOf, stockNeedOf, usefulPurchasesOf, type CoverPurchase } from './missing'

/** "Needs 9 m², there is 5.5, comes Monday": the one count of what is missing, over the plan's own sharing-out. */
const TODAY = '2026-12-22'
const part = (over: Partial<DemandPart> = {}): DemandPart => ({ key: over.workOrderId ?? over.orderId ?? 'k', orderId: 'so-1', orderNumber: 'SEED-SO-0112', orderLineId: 'ol-1', lineSeq: 10, partyId: 'p-1', size: 'L', workOrderId: null, workOrderNumber: null, pieces: 1, dueDate: '2027-01-05', quantity: '9', issued: '0', ...over })
const stock = (quantity: string, lotId: string | null = null) => ({ itemId: 'cow', itemColourId: null, lotId, quantity, hides: 0 }) as never
const purchase = (over: Record<string, unknown> = {}) => ({ itemId: 'cow', itemColourId: null, purchaseOrderLineId: 'pl-1', purchaseOrderId: 'po-1', purchaseOrderNumber: 'SEED-PO-0031', purchaseOrderStatus: 'CONFIRMED', openQuantity: '10', dueDate: '2026-12-28', ...over }) as never
const facts = (status = 'CONFIRMED', dueDate = '2026-12-28') => () => ({ purchaseOrderNumber: 'SEED-PO-0031', purchaseOrderStatus: status, dueDate })
const peg = (over: Partial<Parameters<typeof pegMaterial>[0]> = {}) => pegMaterial({ itemColourId: null, parts: [part()], stock: [stock('5.5')], lotOf: () => undefined, purchases: [], runDate: TODAY, ...over })
const answer = (pegging: ReturnType<typeof peg>, purchaseOf: Parameters<typeof missingOf>[2] = facts(), which: (entry: DemandPart) => boolean = (entry) => entry.orderId === 'so-1') => missingOf({ itemId: 'cow', itemColourId: null, uom: 'M2', pegging }, which, purchaseOf, TODAY)

describe('what is missing for an order', () => {
  it('what it needs, what lies here for it, the rest is missing and nobody ordered it', () => {
    expect(answer(peg())).toMatchObject({ needed: '9.0000', given: '0.0000', there: '5.5000', missing: '3.5000', onTheWay: '0.0000', toOrder: '3.5000', free: '0.0000', comesOn: null, neededOn: '2027-01-05', arrivals: [] })
  })

  it('ordered from the supplier: it says the day', () => {
    expect(answer(peg({ purchases: [purchase()] }))).toMatchObject({ missing: '3.5000', onTheWay: '3.5000', toOrder: '0.0000', comesOn: '2026-12-28', arrivals: [{ purchaseOrderNumber: 'SEED-PO-0031', day: '2026-12-28', quantity: '3.5000', overdue: false }] })
  })

  it('an order that is only a draft is no promise', () => {
    expect(answer(peg({ purchases: [purchase({ purchaseOrderStatus: 'DRAFT' })] }), facts('DRAFT'))).toMatchObject({ missing: '3.5000', onTheWay: '0.0000', toOrder: '3.5000', comesOn: null })
  })

  it('what comes after the need still says when it is here', () => {
    expect(answer(peg({ purchases: [purchase({ dueDate: '2027-01-12' })] }), facts('CONFIRMED', '2027-01-12'))).toMatchObject({ missing: '3.5000', onTheWay: '3.5000', toOrder: '0.0000', comesOn: '2027-01-12' })
  })

  it('one late delivery is promised once: to the order that needs it first, never in full to each', () => {
    const two = peg({ parts: [part({ key: 'b', orderId: 'so-2', orderNumber: 'SEED-SO-0113', quantity: '10', dueDate: '2027-01-09' }), part({ key: 'a', quantity: '10' })], stock: [], purchases: [purchase({ dueDate: '2027-01-20', openQuantity: '14' })] })
    const late = facts('CONFIRMED', '2027-01-20')
    expect(answer(two, late)).toMatchObject({ missing: '10.0000', onTheWay: '10.0000', toOrder: '0.0000', comesOn: '2027-01-20' })
    expect(answer(two, late, (entry) => entry.orderId === 'so-2')).toMatchObject({ missing: '10.0000', onTheWay: '4.0000', toOrder: '6.0000', comesOn: null, arrivals: [{ quantity: '4.0000' }] })
    // Asked for both together it is still one delivery of fourteen.
    expect(answer(two, late, () => true)).toMatchObject({ missing: '20.0000', onTheWay: '14.0000', toOrder: '6.0000' })
  })

  it('what was given counts, and nothing is missing below zero', () => {
    expect(answer(peg({ parts: [part({ issued: '4' })] }))).toMatchObject({ given: '4.0000', there: '5.0000', missing: '0.0000', free: '0.5000' })
    expect(answer(peg({ parts: [part({ issued: '9' })], stock: [] }))).toMatchObject({ missing: '0.0000', arrivals: [] })
  })

  it('stock that waits for its test is no stock, and is said apart', () => {
    const held = peg({ stock: [stock('5.5', 'lot-1')], lotOf: () => ({ qualityStatus: 'QUARANTINE', requiresCrViTest: true, crViStatus: 'PENDING' }) as never })
    expect(answer(held)).toMatchObject({ there: '0.0000', missing: '9.0000', onHold: '5.5000' })
  })

  it('an order that does not need it has no answer; a work order asks for its own part', () => {
    expect(answer(peg(), facts(), (entry) => entry.orderId === 'so-9')).toBeNull()
    const two = peg({ parts: [part({ key: 'a', workOrderId: 'wo-1', quantity: '4' }), part({ key: 'b', workOrderId: 'wo-2', quantity: '5', dueDate: '2027-01-09' })] })
    expect(answer(two, facts(), (entry) => entry.workOrderId === 'wo-1')).toMatchObject({ needed: '4.0000', there: '4.0000', missing: '0.0000' })
    expect(answer(two, facts(), (entry) => entry.workOrderId === 'wo-2')).toMatchObject({ needed: '5.0000', there: '1.5000', missing: '3.5000' })
  })
})

describe('one row of the stock', () => {
  it('adds up every order, and names the first that is short', () => {
    const pegging = peg({ parts: [part({ key: 'a', quantity: '4' }), part({ key: 'b', orderId: 'so-2', orderNumber: 'SEED-SO-0113', quantity: '5', dueDate: '2027-01-09' })] })
    expect(stockNeedOf(pegging)).toEqual({ forOrders: '9.0000', missing: '3.5000', free: '0.0000', firstShort: { orderId: 'so-2', orderNumber: 'SEED-SO-0113', partyId: 'p-1', workOrderId: null, day: '2027-01-09' } })
    expect(freeOf(peg({ stock: [stock('20')] }))).toBe('11.0000')
  })

  it('what other work reserved is not free, and is taken off once', () => {
    const reserved = (over: Record<string, unknown>) => ({ id: 'r-1', itemColourId: null, lotId: null, open: '5', demandOpen: true, workOrderId: 'wo-other', salesOrderLineId: null, ...over }) as never
    // 20 lie here, 9 are needed, 5 are held for work the plan does not know: 6 are free.
    expect(freeOf(peg({ stock: [stock('20')], reservations: [reserved({})] }))).toBe('6.0000')
    // The order's own reservation is part of what it needs.
    expect(freeOf(peg({ stock: [stock('20')], reservations: [reserved({ workOrderId: null, salesOrderLineId: 'ol-1' })] }))).toBe('11.0000')
    // More reserved than the work needs: the rest stays held for it.
    expect(freeOf(peg({ stock: [stock('20')], reservations: [reserved({ workOrderId: null, salesOrderLineId: 'ol-1', open: '12' })] }))).toBe('8.0000')
  })
})

describe('what stands behind a missing thing', () => {
  const NONE = { onHold: '0.0000', comes: '0.0000', comesOn: null, late: '0.0000', written: '0.0000', orders: [], toBuy: '0.0000' }
  const line = (over: Partial<CoverPurchase> = {}): CoverPurchase => ({ orderId: 'po-1', orderNumber: 'SEED-PO-0031', status: 'CONFIRMED', quantity: '9', day: '2026-12-28', ...over })
  const cover = (missing: string, purchases: readonly CoverPurchase[] = [], waits = '0') => coverOf({ missing, waits, purchases, today: TODAY })

  it('nothing here and nothing ordered: all of it is to buy', () => {
    expect(cover('3.5')).toEqual({ ...NONE, toBuy: '3.5000' })
    expect(cover('0', [line()])).toBeNull()
  })

  it('what waits here for its test is not bought a second time', () => {
    expect(cover('9', [], '5.5')).toEqual({ ...NONE, onHold: '5.5000', toBuy: '3.5000' })
    expect(cover('9', [line()], '20')).toEqual({ ...NONE, onHold: '9.0000' })
  })

  it('what is ordered comes, also after the day it is needed; the days that are over are late', () => {
    expect(cover('9', [line({ quantity: '7', day: '2027-01-20' }), line({ orderId: 'po-2', orderNumber: 'SEED-PO-0032', quantity: '1', day: '2026-12-20' })])).toEqual({ ...NONE, comes: '8.0000', comesOn: '2027-01-20', late: '1.0000', toBuy: '1.0000' })
  })

  it('an order nobody sent, or that waits for a yes, stands behind it with its number; what is sent counts first', () => {
    expect(cover('9', [line({ status: 'DRAFT' })])).toEqual({ ...NONE, written: '9.0000', orders: [{ id: 'po-1', number: 'SEED-PO-0031', waitsYes: false }] })
    expect(cover('9', [line({ status: 'PENDING_APPROVAL', day: '2026-12-23' }), line({ orderId: 'po-2', orderNumber: 'SEED-PO-0032', quantity: '4' })])).toEqual({ ...NONE, comes: '4.0000', comesOn: '2026-12-28', written: '5.0000', orders: [{ id: 'po-1', number: 'SEED-PO-0031', waitsYes: true }] })
  })

  it('of the open lines it takes what the plan counted and what comes too late, never what nobody needs', () => {
    const status = (id: string) => (id === 'pl-1' ? { id: 'po-1', status: 'SENT' } : undefined)
    expect(usefulPurchasesOf(peg({ purchases: [purchase()] }), status)).toEqual([{ orderId: 'po-1', orderNumber: 'SEED-PO-0031', status: 'SENT', quantity: '3.5000', day: '2026-12-28' }])
    expect(usefulPurchasesOf(peg({ purchases: [purchase({ dueDate: '2027-01-20' })] }), status)).toMatchObject([{ quantity: '10.0000', day: '2027-01-20' }])
    expect(usefulPurchasesOf(peg({ stock: [stock('9')], purchases: [purchase()] }), status)).toEqual([])
  })

  it('goods that wait for their check are for who needs them first: only the later orders are named to buy for', () => {
    const first = part({ key: 'a', orderId: 'so-1', dueDate: '2027-01-05' })
    const later = part({ key: 'b', orderId: 'so-2', orderNumber: 'SEED-SO-0113', dueDate: '2027-02-10' })
    const pegging = peg({ parts: [later, first], stock: [stock('5.5')] })
    // The first order has 5.5 of its 9; the later one nothing.
    const parts = shortPartsOf(pegging, facts())
    expect(parts.map((entry) => [entry.orderId, entry.quantity]).sort()).toEqual([['so-1', '3.5000'], ['so-2', '9.0000']])
    const turn = (waits: string, purchases: readonly CoverPurchase[] = []) => coverShares(parts, cover('12.5', purchases, waits)!).map((entry) => [entry.orderId, entry.written, entry.toBuy])
    expect(turn('0')).toEqual([['so-1', '0.0000', '3.5000'], ['so-2', '0.0000', '9.0000']])
    expect(turn('4')).toEqual([['so-1', '0.0000', '0.0000'], ['so-2', '0.0000', '8.5000']])
    // What stands on an order that did not go comes next; the rest is to buy for who is last.
    expect(turn('4', [line({ status: 'DRAFT', quantity: '6' })])).toEqual([['so-1', '0.0000', '0.0000'], ['so-2', '6.0000', '2.5000']])
    expect(turn('2', [line({ status: 'DRAFT', quantity: '3' })])).toEqual([['so-1', '1.5000', '0.0000'], ['so-2', '1.5000', '7.5000']])
    // What waits here is said for each: the print window names it.
    expect(coverShares(parts, cover('12.5', [], '4')!).map((entry) => [entry.orderId, entry.waits])).toEqual([['so-1', '3.5000'], ['so-2', '0.5000']])
    // The shares are the whole answer, whatever covers it.
    for (const waits of ['0', '2', '4', '20']) expect(turn(waits).reduce((sum, [, , toBuy]) => sum + Number(toBuy), 0), waits).toBe(Number(cover('12.5', [], waits)!.toBuy))
  })
  it('an order the office ranked is served first, as in the plan, although it is later', () => {
    const early = part({ key: 'a', orderId: 'so-1', dueDate: '2027-01-05' })
    const ranked = part({ key: 'b', orderId: 'so-2', orderNumber: 'SEED-SO-0113', dueDate: '2027-02-10', rank: 1 })
    const turn = (pegging: ReturnType<typeof peg>) => coverShares(shortPartsOf(pegging, facts()), cover('18', [], '9')!).map((entry) => [entry.orderId, entry.toBuy])
    // Nine lie here for their check. The plan gives them to the ranked order: the buyer buys for the early one.
    expect(turn(peg({ parts: [early, ranked] }))).toEqual([['so-2', '0.0000'], ['so-1', '9.0000']])
    // Nobody ranked it: by day.
    expect(turn(peg({ parts: [early, { ...ranked, rank: null }] }))).toEqual([['so-1', '0.0000'], ['so-2', '9.0000']])
  })
})
