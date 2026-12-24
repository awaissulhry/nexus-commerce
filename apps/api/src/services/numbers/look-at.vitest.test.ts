/** The sentences of "What to look at" and the map of sizes: when they speak, what they say, and when they keep quiet. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))
const { buildSizeMap, scalesOf } = await import('./sizes.js')
const { lookAt, shortName } = await import('./look-at.js')
const { addDays } = await import('./period.js')

const today = '2026-10-31'
const product = (id: string, size: string, more: Record<string, unknown> = {}) => ({ id, sku: `TEST-${id}`, name: 'Storm jacket, waterproof', parentId: 'storm', groupId: 'storm~black', colour: 'Black', size, brand: 'Test', type: 'JACKET', photo: null, costCents: 4000, ...more })
const line = (day: string, productId: string, more: Record<string, unknown> = {}) => ({ source: 'ORDER', orderId: `o${Math.random()}`, orderNo: '', lineId: null, day, hour: 9, channel: 'AMAZON', market: 'DE', country: 'DE', area: null, sentByAmazon: false, status: 'DELIVERED', sku: `TEST-${productId}`, productId, pieces: 1, currency: 'EUR', paidCents: 11900, netCents: 10000, paidEur: 11900, netEur: 10000, vatShare: 0, vatPercent: 19, vatPlace: 'EU', vatFrom: 'MARKET', orders: 0, apart: null, ...more })
const stock = (free: number, orders: Array<[string, string, number]> = []) => ({ totalAvailable: free, openShipments: [], openPurchaseOrders: orders.map(([poNumber, day, remainingUnits]) => ({ purchaseOrderId: `id-${poNumber}`, poNumber, expectedAt: new Date(`${day}T00:00:00Z`), remainingUnits, countsAsSupply: true })) })
const many = (n: number, daysAgo: (i: number) => number, id: string) => Array.from({ length: n }, (_, i) => line(addDays(today, -daysAgo(i)), id))
const map = (input: Record<string, unknown>) => buildSizeMap({ products: [product('m', 'M'), product('l', 'L')], lines: [], backs: [], atp: new Map(), today, ...input } as never)
const book = { range: { firstDay: '2026-10-01', lastDay: today }, lines: [], costs: [], refunds: [], unknownRefunds: [], back: [], ads: { lines: [], byProduct: [], missingDays: [], leftOut: [], failed: [], amazonThrough: null }, products: new Map(), withCosts: false } as never
const look = (sizes: ReturnType<typeof map>, lines: unknown[]) => lookAt({ book, before: null, sizes: { ...sizes, today, lines } as never, costs: false })

describe('the map of sizes', () => {
  it('says sold, sent back and days of stock, in wearing order', () => {
    const { rows } = map({ lines: [...many(10, (i) => i * 3, 'm'), ...many(4, (i) => 40 + i, 'l')], backs: [{ productId: 'm', pieces: 4, why: 'apparel too small' }], atp: new Map([['m', stock(2)], ['l', stock(5)]]) })
    expect(rows[0].cells.map((c) => c.size)).toEqual(['M', 'L'])
    const [m, l] = rows[0].cells
    expect(m).toMatchObject({ sold: 10, soldLong: 10, back: 4, backPercent: 40, backOften: true, backWhy: 'small', stock: 2, stockDays: 6, soonGone: true })
    // Nothing sold in 30 days: nobody can say how long the stock lasts. Not 0 and not for ever.
    expect(l).toMatchObject({ sold: 0, soldLong: 4, stockDays: null, soonGone: false, backPercent: null, backOften: false })
  })
  it('🔴 keeps quiet about two pieces', () => {
    const [m] = map({ lines: many(2, (i) => i, 'm'), backs: [{ productId: 'm', pieces: 2, why: 'too small' }], atp: new Map([['m', stock(0)]]) }).rows[0].cells
    expect(m).toMatchObject({ soonGone: false, backOften: false, backPercent: null })
  })
  it('puts rows with the same sizes under one head', () => {
    const row = (groupId: string, sizes: string[]) => ({ groupId, cells: sizes.map((size) => ({ size })) }) as never
    expect(scalesOf([row('a', ['S', 'M', 'L']), row('b', ['48', '50', '52']), row('c', ['M', 'L', 'XL']), row('d', [])])).toEqual([{ sizes: ['S', 'M', 'L', 'XL'], groupIds: ['a', 'c'] }, { sizes: ['48', '50', '52'], groupIds: ['b'] }])
  })
})

describe('what to look at', () => {
  it('names the size that is soon gone, and the order that is late', () => {
    const lines = many(15, (i) => i * 2, 'm')
    const [first] = look(map({ lines, atp: new Map([['m', stock(2, [['PO-0138', '2026-10-28', 24]])]]) }), lines)
    expect(first).toMatchObject({ kind: 'SOON_GONE', title: 'Storm jacket Black M last 4 days', detail: '24 are on the way, but PO-0138 is 3 days late.', button: 'Open order', to: { place: 'PURCHASE_ORDER', id: 'id-PO-0138' } })
  })
  it('says that nothing is on the way', () => {
    const lines = many(15, (i) => i * 2, 'm')
    expect(look(map({ lines, atp: new Map([['m', stock(0)]]) }), lines)[0]).toMatchObject({ tone: 'bad', title: 'Storm jacket Black M is sold out', detail: '15 pieces sold in 30 days. None are on the way.', button: 'Reorder' })
  })
  it('names the market that sells less, and why', () => {
    const lines = [...many(28, (i) => 8 + i, 'm'), ...many(2, (i) => 1 + i, 'l')]
    const down = look(map({ lines, atp: new Map([['m', stock(0, [['PO-1', '2026-11-12', 40]])], ['l', stock(90)]]) }), lines).find((l) => l.kind === 'MARKET_DOWN')
    expect(down).toMatchObject({ title: 'Amazon Germany: 71 % less in 7 days', detail: 'Storm jacket Black M is sold out. 40 come on 12 Nov.', eur: 50000, to: { place: 'SALES', channel: 'AMAZON', market: 'DE' } })
  })
  it('🔴 a market with few orders is no news, and today is not over', () => {
    const few = many(6, (i) => 8 + i * 4, 'l')
    const steady = [...many(28, (i) => 8 + i, 'l'), ...many(6, (i) => 1 + i, 'l')]
    for (const lines of [few, steady]) expect(look(map({ lines, atp: new Map([['l', stock(500)]]) }), lines).filter((l) => l.kind === 'MARKET_DOWN')).toEqual([])
  })
  it('names the size that comes back', () => {
    const lines = [...many(20, (i) => i * 4, 'm'), ...many(20, (i) => i * 4, 'l')]
    const back = look(map({ lines, backs: [...Array(6).fill({ productId: 'm', pieces: 1, why: 'size too small' }), { productId: 'l', pieces: 2, why: null }], atp: new Map([['m', stock(900)], ['l', stock(900)]]) }), lines).find((l) => l.kind === 'COMES_BACK')
    expect(back).toMatchObject({ title: '30 % of Storm jacket Black M come back', detail: 'Buyers say "too small". Other sizes: 10 %.', button: 'See sizes' })
  })
  it('keeps shop titles short', () => {
    expect([shortName('Storm jacket, waterproof, CE', 'Black'), shortName('A very long name that no person would ever say in one breath', null)]).toEqual(['Storm jacket Black', 'A very long name that no person would…'])
  })
})
