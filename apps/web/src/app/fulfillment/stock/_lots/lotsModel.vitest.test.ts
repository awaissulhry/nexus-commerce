import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LOTS_PARAMS, filterLots, findLots, lotRows, lotTiles, newLotBody, newLotHeld, parseLotsParams, recallRef,
  serializeLotsParams, traceSplit, type ApiLot, type ApiRecall, type TraceMovement,
} from './lotsModel'

const NOW = Date.UTC(2026, 11, 14, 12)
const day = (d: number) => new Date(NOW + d * 86_400_000).toISOString()
const lot = (id: string, over: Partial<ApiLot> = {}): ApiLot => ({
  id, lotNumber: id.toUpperCase(), receivedAt: day(-30), expiresAt: null, unitsReceived: 10, unitsRemaining: 5, supplierLotRef: `SUP-${id}`,
  product: { id: `p-${id}`, sku: `SKU-${id}`, name: `Product ${id}` }, ...over,
})
const recall = (id: string, l: ApiLot, status: 'OPEN' | 'CLOSED' = 'OPEN'): ApiRecall => ({
  id, lotId: l.id, reason: 'visor clip can crack', status, openedAt: day(-1), openedBy: 'Luca', closedAt: null, closedBy: null, notes: null, lot: l,
})

describe('the address', () => {
  it('reads the product window links (view=recalls&recall=…) and keeps the keys it does not own', () => {
    const p = parseLotsParams('view=recalls&recall=rc1&product=SKU-A&tab=lots')
    expect(p.view).toBe('recalls')
    expect(p.recall).toBe('rc1')
    expect(serializeLotsParams({ ...p, recall: '' }, 'view=recalls&recall=rc1&product=SKU-A&tab=lots')).toBe('product=SKU-A&tab=lots&view=recalls')
  })
  it('round-trips the lot filters; the defaults leave the address empty', () => {
    expect(serializeLotsParams(DEFAULT_LOTS_PARAMS)).toBe('')
    const s = { ...DEFAULT_LOTS_PARAMS, expires: '30' as const, sku: ['A', 'B'], all: true, trace: 'LOT-1', page: 2, pageSize: 100 }
    expect(parseLotsParams(serializeLotsParams(s))).toEqual(s)
    expect(parseLotsParams('expires=soon&rows=7&page=-2')).toMatchObject({ expires: '', pageSize: 50, page: 1 })
  })
})

describe('lot rows', () => {
  it('lists a recalled lot even when used up, recalled first, then FEFO with no expiry last', () => {
    const used = lot('a', { unitsRemaining: 0 })
    const rows = lotRows([lot('b', { expiresAt: day(40) }), lot('c'), lot('d', { expiresAt: day(12) })], [recall('rc1', used)], NOW)
    expect(rows.map((r) => `${r.id}:${r.status}`)).toEqual(['a:recalled', 'd:active', 'b:active', 'c:active'])
    expect(rows[0].recallId).toBe('rc1')
    expect(filterLots(rows, DEFAULT_LOTS_PARAMS, NOW).map((r) => r.id)).toEqual(['a', 'd', 'b', 'c'])
  })
  it('marks expiry amber within 30 days, red and "expired" once past', () => {
    const [soon, past] = lotRows([lot('s', { expiresAt: day(12) }), lot('p', { expiresAt: day(-3) })], [], NOW).sort((x) => (x.id === 's' ? -1 : 1))
    expect([soon.expiryTone, soon.days]).toEqual(['warning', 12])
    expect([past.expiryTone, past.status]).toEqual(['danger', 'expired'])
  })
  it('filters by expiry window, SKU, search and the Active only switch', () => {
    const rows = lotRows([lot('a', { expiresAt: day(12) }), lot('b', { expiresAt: day(60) }), lot('c', { unitsRemaining: 0 })], [], NOW)
    expect(filterLots(rows, { ...DEFAULT_LOTS_PARAMS, expires: '30' }, NOW).map((r) => r.id)).toEqual(['a'])
    expect(filterLots(rows, { ...DEFAULT_LOTS_PARAMS, expires: '90' }, NOW).map((r) => r.id)).toEqual(['a', 'b'])
    expect(filterLots(rows, { ...DEFAULT_LOTS_PARAMS, q: 'sup-b' }, NOW).map((r) => r.id)).toEqual(['b'])
    expect(filterLots(rows, DEFAULT_LOTS_PARAMS, NOW).map((r) => r.id)).toEqual(['a', 'b'])
    expect(filterLots(rows, { ...DEFAULT_LOTS_PARAMS, all: true }, NOW).map((r) => r.id)).toContain('c')
  })
  it('counts the tiles over lots with units', () => {
    const rows = lotRows([lot('a', { expiresAt: day(12), unitsRemaining: 9 }), lot('b', { expiresAt: day(60) }), lot('c')], [recall('r', lot('d', { unitsRemaining: 4 }))], NOW)
    const t = lotTiles(rows)
    expect(t.within30).toEqual({ lots: 1, units: [9] })
    expect(t.within90.lots).toBe(2)
    expect(t.recalled.first?.id).toBe('d')
    expect(t.active).toEqual({ lots: 4, units: 23, noExpiryProducts: 2 })
  })
  it('finds a trace by lot, then supplier lot, then SKU', () => {
    const rows = lotRows([lot('a'), lot('b')], [], NOW)
    expect(findLots(rows, 'a').map((r) => r.id)).toEqual(['a'])
    expect(findLots(rows, 'sup-b').map((r) => r.id)).toEqual(['b'])
    expect(findLots(rows, 'sku-a').map((r) => r.id)).toEqual(['a'])
    expect(findLots(rows, 'LOT-9999')).toEqual([])
  })
})

describe('trace split', () => {
  const m = (change: number, over: Partial<TraceMovement> = {}): TraceMovement => ({ id: String(Math.random()), createdAt: day(-2), change, reason: 'ORDER_PLACED', orderId: null, shipmentId: null, returnId: null, actor: null, ...over })
  it('splits the units into with buyers, returned, on our shelf and other', () => {
    const s = traceSplit({ unitsReceived: 10, unitsRemaining: 4 }, [
      m(10, { reason: 'INBOUND_RECEIVED' }), m(-3, { orderId: 'o1' }), m(-2, { orderId: 'o2' }), m(-1, { orderId: 'o3' }), m(1, { returnId: 'r1', orderId: 'o3' }),
    ])
    expect([s.withBuyers, s.returned, s.onShelf, s.other]).toEqual([5, 1, 4, 0])
    expect(s.orders.map((o) => o.orderId).sort()).toEqual(['o1', 'o2', 'o3'])
    expect(s.orders.find((o) => o.orderId === 'o3')?.returned).toBe(1)
  })
  it('puts what no movement explains in "other", never below zero', () => {
    expect(traceSplit({ unitsReceived: 10, unitsRemaining: 7 }, []).other).toBe(3)
    expect(traceSplit({ unitsReceived: 2, unitsRemaining: 5 }, []).other).toBe(0)
  })
})

describe('small words', () => {
  it('gives a recall a short reference from its id', () => {
    expect(recallRef('ckx9a8-0003')).toBe('RC-0003')
  })
  it('holds Save lot until the form is whole, and sends the lot body', () => {
    expect(newLotHeld({ productId: '', lotNumber: 'L', supplierLot: '', units: '1', expires: '' })).toMatch(/product/)
    expect(newLotHeld({ productId: 'p', lotNumber: 'L', supplierLot: '', units: '0', expires: '' })).toMatch(/whole number/)
    expect(newLotHeld({ productId: 'p', lotNumber: 'L', supplierLot: '', units: '6', expires: '' })).toBeNull()
    expect(newLotBody({ productId: 'p', lotNumber: ' LOT-2480 ', supplierLot: '', units: '6', expires: '2027-01-08' }))
      .toEqual({ productId: 'p', lotNumber: 'LOT-2480', unitsReceived: 6, expiresAt: '2027-01-08T12:00:00.000Z', supplierLotRef: null })
  })
})
