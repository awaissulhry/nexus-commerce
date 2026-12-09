/**
 * Outbound T5 — the pure Ready / Waiting for stock split (ship-readiness.ts classifyShipReadiness): own holds cover,
 * warehouse `available` covers the rest, the pool is shared out in ship-by order, an order that does not fit takes
 * nothing, an unlinked line is short. Invented ids only.
 */
import { describe, expect, it } from 'vitest'
import { classifyShipReadiness, type ReadinessOrder } from './ship-readiness.js'

const at = (h: number) => new Date(Date.UTC(2026, 3, 10, 12 + h))
const order = (id: string, shipBy: number | null, items: ReadinessOrder['items'], purchase = -10): ReadinessOrder =>
  ({ id, shipByDate: shipBy == null ? null : at(shipBy), purchaseDate: at(purchase), items })
const line = (productId: string | null, quantity: number, sku = `TEST-${productId ?? 'NONE'}`) => ({ sku, productId, quantity })

describe('classifyShipReadiness', () => {
  it('two orders compete for the last unit: the earlier ship-by wins, the later is short by one', () => {
    const r = classifyShipReadiness([[order('test-late', 20, [line('p1', 1)]), order('test-early', 2, [line('p1', 1)])]], [], new Map([['p1', 1]]))
    expect(r.get('test-early')).toEqual({ stockState: 'READY', shortUnits: 0, shortLines: [] })
    expect(r.get('test-late')).toEqual({ stockState: 'SHORT', shortUnits: 1, shortLines: [{ sku: 'TEST-p1', productId: 'p1', need: 1, have: 0, reason: 'SHORT' }] })
  })

  it('no ship-by date goes last; equal dates fall back to the purchase date', () => {
    const r = classifyShipReadiness([[
      order('test-none', null, [line('p1', 1)], -50),
      order('test-b', 5, [line('p1', 1)], -5),
      order('test-a', 5, [line('p1', 1)], -9),
    ]], [], new Map([['p1', 2]]))
    expect(r.get('test-a')?.stockState).toBe('READY')
    expect(r.get('test-b')?.stockState).toBe('READY')
    expect(r.get('test-none')?.stockState).toBe('SHORT')
  })

  it("an order's own HARD holds cover its line without touching the shared pool", () => {
    const r = classifyShipReadiness(
      [[order('test-held', 1, [line('p2', 2)]), order('test-free', 2, [line('p2', 1)])]],
      [{ orderId: 'test-held', productId: 'p2', quantity: 2 }],
      new Map([['p2', 1]]),
    )
    expect(r.get('test-held')?.stockState).toBe('READY')
    expect(r.get('test-free')?.stockState).toBe('READY') // the pool's one unit is still there
  })

  it('a partial hold: the rest comes from the pool; short counts only what neither covers', () => {
    const r = classifyShipReadiness([[order('test-part', 1, [line('p3', 5)])]], [{ orderId: 'test-part', productId: 'p3', quantity: 2 }], new Map([['p3', 1]]))
    expect(r.get('test-part')).toMatchObject({ stockState: 'SHORT', shortUnits: 2, shortLines: [{ need: 5, have: 3 }] })
  })

  it('an order that does not fit takes nothing, so a later order that fits is ready', () => {
    const r = classifyShipReadiness([[order('test-big', 1, [line('p4', 3)]), order('test-small', 2, [line('p4', 2)])]], [], new Map([['p4', 2]]))
    expect(r.get('test-big')?.stockState).toBe('SHORT')
    expect(r.get('test-small')?.stockState).toBe('READY')
  })

  it('a multi-line order is ready only when every product fits; two lines of one product add up', () => {
    const r = classifyShipReadiness([[
      order('test-two', 1, [line('p5', 1), line('p6', 1)]),
      order('test-dup', 2, [line('p7', 1), line('p7', 1)]),
    ]], [], new Map([['p5', 1], ['p7', 1]]))
    expect(r.get('test-two')).toMatchObject({ stockState: 'SHORT', shortUnits: 1, shortLines: [{ productId: 'p6' }] })
    expect(r.get('test-dup')).toMatchObject({ stockState: 'SHORT', shortUnits: 1, shortLines: [{ productId: 'p7', need: 2, have: 1 }] })
  })

  it('a line with no product link is short (UNLINKED)', () => {
    const r = classifyShipReadiness([[order('test-unlinked', 1, [line(null, 2, 'TEST-ORPHAN')])]], [], new Map())
    expect(r.get('test-unlinked')).toEqual({ stockState: 'SHORT', shortUnits: 2, shortLines: [{ sku: 'TEST-ORPHAN', productId: null, need: 2, have: 0, reason: 'UNLINKED' }] })
  })

  it('later groups (snoozed, held) only get what the earlier group leaves', () => {
    const r = classifyShipReadiness([[order('test-active', 50, [line('p8', 1)])], [order('test-snoozed', 1, [line('p8', 1)])]], [], new Map([['p8', 1]]))
    expect(r.get('test-active')?.stockState).toBe('READY')
    expect(r.get('test-snoozed')?.stockState).toBe('SHORT')
  })

  it('a negative available counts as zero', () => {
    const r = classifyShipReadiness([[order('test-neg', 1, [line('p9', 1)])]], [], new Map([['p9', -3]]))
    expect(r.get('test-neg')?.stockState).toBe('SHORT')
  })
})
