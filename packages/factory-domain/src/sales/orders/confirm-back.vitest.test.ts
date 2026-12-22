import { describe, expect, it } from 'vitest'
import { standsSentence } from '../../core/take-back'
import { printBackStops } from '../../production/print-start/take-back'
import { confirmBackHeld, confirmBackStops, printGoesToo, type ConfirmBackFacts } from './confirm-back'
import { canTransition } from '../../state/machine'
import { followMoves, salesOrderMachine, type SalesOrderStatus } from './orders'

const NOTHING: ConfirmBackFacts = { status: 'CONFIRMED', print: null, printStands: [], workOrders: [], paid: [], invoices: [], shipments: [] }
const stop = (facts: Partial<ConfirmBackFacts>) => confirmBackStops({ ...NOTHING, ...facts }).map((row) => standsSentence(row).en)

describe('taking a confirm back', () => {
  it('nothing was built on it: it goes back', () => {
    expect(confirmBackStops(NOTHING)).toEqual([])
    expect(confirmBackHeld('CONFIRMED')).toBeNull()
  })
  it('names each record that stands on it, with what to do first', () => {
    expect(stop({ shipments: [{ id: 's', number: 'SH-1' }] })).toEqual(['Shipment SH-1 was made for it: undo that first.'])
    expect(stop({ invoices: [{ id: 'i', number: '2026/14' }] })).toEqual(['Invoice 2026/14 was issued: credit it first.'])
    expect(stop({ invoices: [{ id: 'i', number: null }] })).toEqual(['A draft invoice was made for it: delete the draft first.'])
    expect(stop({ paid: [{ id: 'd', label: 'Deposit' }] })).toEqual(['The customer paid something on it: take the payment out first.'])
    expect(stop({ workOrders: [{ id: 'w', number: 'WO-7' }] })).toEqual(['Work order WO-7 is on the floor: cancel it first.'])
  })
  it('a print nobody started goes back with it; one whose basket was started stands on it', () => {
    const print = { id: 'p', day: '2026-12-22' }
    expect(printGoesToo({ print, printStands: [] })).toBe(true)
    expect(stop({ print })).toEqual([])
    const begun = printBackStops({ begunBaskets: [{ id: 'b', code: 'B-0412' }], begunWorkOrders: [], shared: [] })
    expect(printGoesToo({ print, printStands: begun })).toBe(false)
    expect(stop({ print, printStands: begun })).toEqual(['Basket B-0412 was started: the work goes on, cancel the order or change its lines.'])
  })
  it('only a confirmed order, or one printed with nothing begun, goes back; every other state says why', () => {
    const held: SalesOrderStatus[] = ['READY', 'PARTLY_SHIPPED', 'SHIPPED', 'DELIVERED', 'CLOSED', 'CANCELLED', 'PENDING_APPROVAL']
    for (const status of held) expect(confirmBackHeld(status)?.en, status).toBeTruthy()
    expect(confirmBackHeld('IN_PRODUCTION')).toBeNull()
  })
})

describe('taking the start of the work back', () => {
  it('stops at a basket begun, material out, and work shared with another order; three baskets are named, not fifty', () => {
    const many = Array.from({ length: 50 }, (_, index) => ({ id: `b${index}`, code: `B-${index}` }))
    expect(printBackStops({ begunBaskets: many, begunWorkOrders: [], shared: [] })).toHaveLength(3)
    expect(printBackStops({ begunBaskets: [], begunWorkOrders: [{ id: 'w', number: 'WO-7' }], shared: [{ id: 'w', number: 'WO-7', orders: ['SO-2'] }] }).map((row) => standsSentence(row).en)).toEqual([
      'Material was given out for WO-7: take the material back first.',
      'WO-7 also makes SO-2: take this order’s lines off it.',
    ])
  })
  it('the one way from "in production" to "confirmed", and no follow ever plans it', () => {
    expect(canTransition(salesOrderMachine, 'IN_PRODUCTION', 'CONFIRMED', {}).ok).toBe(false)
    expect(canTransition(salesOrderMachine, 'IN_PRODUCTION', 'CONFIRMED', { printTakenBack: true }).ok).toBe(true)
    expect(canTransition(salesOrderMachine, 'PENDING_APPROVAL', 'CONFIRMED', {}).ok).toBe(true)
    expect(followMoves('IN_PRODUCTION', { releasedWorkOrders: 0, shipped: 'NONE' })).toEqual([])
    // Every work order cancelled: a late event of the print moves nothing.
    expect(followMoves('CONFIRMED', { releasedWorkOrders: 0 })).toEqual([])
  })
})
