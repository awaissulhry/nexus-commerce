import { describe, expect, it } from 'vitest'
import { NO_ANSWER, moveAnswer, moveAsks, moveBlock, moveBody, moveHeld, moveSplit } from './bulkStatus'
import type { ArrivalRow } from './arrivalsModel'

const row = (n: number, status: string, more: Partial<ArrivalRow> = {}): ArrivalRow => ({
  id: `s${n}`, type: 'SUPPLIER', status, reference: null, version: n, expectedAt: null, updatedAt: '2026-12-14T09:00:00.000Z',
  purchaseOrder: { poNumber: `PO-${n}` }, items: [{ id: `l${n}`, sku: 'GALE-JKT-BLK-M', quantityExpected: 12, quantityReceived: 0 }], ...more,
})
const counted = { items: [{ id: 'l', sku: 'GALE-JKT-BLK-M', quantityExpected: 12, quantityReceived: 5 }] }

describe('one new status for several arrivals', () => {
  it('a lorry with three shipments: those still on the way are marked arrived, the others stay and say why', () => {
    const split = moveSplit([row(1, 'SUBMITTED'), row(2, 'IN_TRANSIT'), row(3, 'RECEIVING'), row(4, 'DRAFT'), row(5, 'CLOSED')], 'ARRIVED')
    expect(split.go.map((r) => r.id)).toEqual(['s1', 's2'])
    expect(split.stay.map((x) => x.why)).toEqual(['PO-3 is here already.', 'PO-4 is a draft. Open it and mark it expected first.', 'PO-5 is received already.'])
    expect(moveSplit([row(1, 'SUBMITTED'), row(2, 'IN_TRANSIT')], 'IN_TRANSIT')).toMatchObject({ go: [{ id: 's1' }], stay: [{ why: 'PO-2 is in transit already.' }] })
  })
  it('🔴 a shipment that received units is never cancelled here: it is closed short', () => {
    expect(moveBlock(row(1, 'PARTIALLY_RECEIVED', counted), 'CANCELLED')).toBe('PO-1 received 5 units. Close it short instead.')
    expect(['CLOSED', 'RECEIVED', 'CANCELLED'].map((status) => moveBlock(row(2, status), 'CANCELLED'))).toEqual(['PO-2 is closed already.', 'PO-2 is received in full. Close it instead.', 'PO-2 is cancelled already.'])
    expect(moveBlock(row(3, 'ARRIVED'), 'CANCELLED')).toBeNull()
  })
  it('an old send to Amazon and an old transfer are read only', () => {
    for (const to of ['ARRIVED', 'IN_TRANSIT', 'CANCELLED'] as const) {
      expect(moveBlock(row(1, 'SUBMITTED', { type: 'FBA' }), to)).toBe('PO-1 is an old send to Amazon: read only.')
      expect(moveBlock(row(1, 'SUBMITTED', { type: 'TRANSFER' }), to)).toBe('PO-1 is an old transfer: read only.')
    }
  })
  it('no question when all of them can go; always one before a cancel', () => {
    const all = moveSplit([row(1, 'SUBMITTED'), row(2, 'SUBMITTED')], 'ARRIVED')
    expect([moveAsks(all, 'ARRIVED'), moveAsks(all, 'CANCELLED'), moveHeld(all, 'ARRIVED')]).toEqual([false, true, null])
    expect(moveAsks(moveSplit([row(1, 'SUBMITTED'), row(2, 'ARRIVED')], 'ARRIVED'), 'ARRIVED')).toBe(true)
    expect(moveHeld(moveSplit([row(2, 'ARRIVED')], 'ARRIVED'), 'ARRIVED')).toBe('PO-2 is here already.')
    expect(moveHeld(moveSplit([row(2, 'ARRIVED'), row(3, 'CLOSED')], 'ARRIVED'), 'ARRIVED')).toBe('None of them can be marked arrived')
  })
  it('🔴 each request says the version its row showed; the reason goes only with a cancel', () => {
    expect(moveBody(row(7, 'SUBMITTED'), 'ARRIVED', 'x')).toEqual({ status: 'ARRIVED', expectedVersion: 7 })
    expect(moveBody(row(7, 'SUBMITTED'), 'CANCELLED', 'Ordered by mistake')).toEqual({ status: 'CANCELLED', expectedVersion: 7, reason: 'Ordered by mistake' })
  })
  it('the answer names each one that did not move, and never says that all did', () => {
    const [a, b, c] = [row(1, 'SUBMITTED'), row(2, 'SUBMITTED'), row(3, 'SUBMITTED')]
    expect(moveAnswer('ARRIVED', [{ row: a, refused: null }, { row: b, refused: null }])).toEqual({ done: '2 shipments marked arrived. Count the units in with Receive.', refused: null })
    expect(moveAnswer('IN_TRANSIT', [{ row: a, refused: null }, { row: b, refused: 'This shipment changed since you opened it. Reload it and try again.' }, { row: c, refused: NO_ANSWER }])).toEqual({
      done: null, refused: `PO-2: This shipment changed since you opened it. Reload it and try again. PO-3: ${NO_ANSWER} The other 1 is marked in transit.`,
    })
    expect(moveAnswer('CANCELLED', [{ row: a, refused: 'No.' }])).toEqual({ done: null, refused: 'PO-1: No.' })
  })
})
