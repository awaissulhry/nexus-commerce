import { describe, expect, it } from 'vitest'
import { pegMaterial, type DemandPart } from '../mrp/net'
import { coverOf, freeOf, missingOf, stockNeedOf } from './missing'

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
  const every = () => true
  it('nothing here and nothing ordered: all of it is to buy', () => {
    expect(coverOf('3.5', answer(peg(), facts(), every))).toEqual({ onHold: '0.0000', comes: '0.0000', comesOn: null, late: false, toBuy: '3.5000' })
    expect(coverOf('4', null)).toMatchObject({ toBuy: '4.0000' })
    expect(coverOf('0', null)).toBeNull()
  })

  it('what is here on hold is not bought a second time', () => {
    const held = peg({ stock: [stock('5.5', 'lot-1')], lotOf: () => ({ qualityStatus: 'QUARANTINE', requiresCrViTest: true, crViStatus: 'PENDING' }) as never })
    expect(coverOf('9', answer(held, facts(), every))).toMatchObject({ onHold: '5.5000', comes: '0.0000', toBuy: '3.5000' })
    const more = peg({ stock: [stock('20', 'lot-1')], lotOf: () => ({ qualityStatus: 'QUARANTINE', requiresCrViTest: false, crViStatus: 'NOT_REQUIRED' }) as never })
    expect(coverOf('9', answer(more, facts(), every))).toMatchObject({ onHold: '9.0000', toBuy: '0.0000' })
  })

  it('what is ordered comes, with the day all of it is here; a draft is still to buy', () => {
    expect(coverOf('3.5', answer(peg({ purchases: [purchase()] }), facts(), every))).toMatchObject({ comes: '3.5000', comesOn: '2026-12-28', late: false, toBuy: '0.0000' })
    expect(coverOf('3.5', answer(peg({ purchases: [purchase({ purchaseOrderStatus: 'DRAFT' })] }), facts('DRAFT'), every))).toMatchObject({ comes: '0.0000', comesOn: null, toBuy: '3.5000' })
    expect(coverOf('3.5', answer(peg({ purchases: [purchase({ dueDate: '2026-12-01' })] }), facts('CONFIRMED', '2026-12-01'), every))).toMatchObject({ comes: '3.5000', late: true, toBuy: '0.0000' })
  })
})
