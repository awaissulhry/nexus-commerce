/**
 * Days that Nexus holds no orders of come from the day sums of the channel (sales.ts dayTotals). One late old order took
 * all of them away: they counted only before the FIRST order of a channel and market, whatever order that was. A cancelled
 * order of 5 January cut a year from 202,664.95 to 153,577.55 euro (25 December 2026).
 *
 * Real SQL (PGlite, production schema). Every amount is 122.00 with 22 % VAT = 100.00 for one piece.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { formulaDatabase } from '../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
const { rangeOfDays } = await import('./period.js')
const { lessHeld, readSales, readingContext } = await import('./sales.js')

const inside = <T>(work: () => Promise<T>): Promise<T> => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client as any
const at = (day: string) => new Date(`${day}T10:00:00Z`)
const DAY = 86_400_000

/** What the channel's report says of a day. */
const report = (day: string, pieces: number, more: Record<string, unknown> = {}) =>
  db().dailySalesAggregate.create({ data: { sku: 'TEST-JACKET', channel: 'AMAZON', marketplace: 'IT', day: new Date(`${day}T00:00:00Z`), unitsSold: pieces, ordersCount: pieces, grossRevenue: (122 * pieces).toFixed(2), source: 'AMAZON_REPORT', ...more } })
let number = 0
/** `readLate`: how many days after the purchase Nexus first saw the order. */
const order = (day: string, { readLate = 0, pieces = 1, ...more }: { readLate?: number; pieces?: number } & Record<string, unknown> = {}) => {
  const id = `T${++number}`
  return db().order.create({ data: {
    id, channel: 'AMAZON', channelOrderId: `TEST-${id}`, marketplace: 'IT', purchaseDate: at(day), createdAt: new Date(at(day).getTime() + readLate * DAY), totalPrice: (122 * pieces).toFixed(2), currencyCode: 'EUR', status: 'DELIVERED',
    customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { countryCode: 'IT' }, items: { create: [{ sku: 'TEST-JACKET', quantity: pieces, price: '122.00' }] }, ...more,
  } })
}
/** Per day: sales without VAT in euro, pieces, orders, and where they come from. */
const days = (first: string, last: string) => inside(async () => {
  const out: Record<string, { sales: number; pieces: number; orders: number; from: string }> = {}
  for (const l of await readSales(rangeOfDays(first, last, 'Europe/Rome'), await readingContext())) {
    const d = (out[l.day] ??= { sales: 0, pieces: 0, orders: 0, from: '' })
    d.sales += l.netEur! / 100; d.pieces += l.pieces; d.orders += l.orderId ? 1 : l.orders
    d.from = [...new Set([...d.from.split('+').filter(Boolean), l.source === 'ORDER' ? 'order' : 'sum'])].sort().join('+')
  }
  return out
})
const total = async (first: string, last: string) => Object.values(await days(first, last)).reduce((s, d) => s + d.sales, 0)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().accountSettings.create({ data: { businessName: 'Test shop', country: 'IT', timezone: 'Europe/Rome', currency: 'EUR' } })
    await db().marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon IT', region: 'EU', currency: 'EUR', language: 'it', vatRate: 22 } })
  })
}, 180_000)
afterAll(async () => { await database?.close() }, 60_000)
beforeEach(() => inside(async () => {
  await db().order.deleteMany({}); await db().dailySalesAggregate.deleteMany({})
  // June to August: the report alone, 2 pieces on each of these days. From 1 September on Nexus reads the orders as they come.
  for (const day of ['2026-06-10', '2026-07-10', '2026-08-10', '2026-08-31']) await report(day, 2)
  await order('2026-09-01'); await order('2026-09-05')
}))

describe('the day sums of the channel', () => {
  it('stand for the days before Nexus read the orders, up to the last one', async () => {
    expect(await days('2026-06-01', '2026-09-30')).toEqual({
      '2026-06-10': { sales: 200, pieces: 2, orders: 2, from: 'sum' }, '2026-07-10': { sales: 200, pieces: 2, orders: 2, from: 'sum' }, '2026-08-10': { sales: 200, pieces: 2, orders: 2, from: 'sum' }, '2026-08-31': { sales: 200, pieces: 2, orders: 2, from: 'sum' },
      '2026-09-01': { sales: 100, pieces: 1, orders: 1, from: 'order' }, '2026-09-05': { sales: 100, pieces: 1, orders: 1, from: 'order' },
    })
  })
  it('🔴 a cancelled old order takes nothing away', async () => {
    await inside(() => order('2026-01-05', { readLate: 200, status: 'CANCELLED', totalPrice: '0.00' }))
    expect(await total('2026-06-01', '2026-09-30')).toBe(1000)
  })
  it('🔴 a cancelled order that was read on its day takes nothing away either', async () => {
    await inside(() => order('2026-06-05', { status: 'CANCELLED' }))
    expect(await total('2026-06-01', '2026-09-30')).toBe(1000)
  })
  it('🔴 a late old order stands beside the sum of its own day, less itself, and leaves every other day', async () => {
    await inside(() => order('2026-06-10', { readLate: 60 }))
    const got = await days('2026-06-01', '2026-09-30')
    expect(got['2026-06-10']).toEqual({ sales: 200, pieces: 2, orders: 2, from: 'order+sum' })
    expect(await total('2026-06-01', '2026-09-30')).toBe(1000)
  })
  it('🔴 a cancelled piece of the report is not sold: it is taken off its day', async () => {
    await inside(() => order('2026-06-10', { readLate: 60, status: 'CANCELLED' }))
    expect((await days('2026-06-10', '2026-06-10'))['2026-06-10']).toEqual({ sales: 100, pieces: 1, orders: 1, from: 'sum' })
  })
  it('🔴 one order read in June and then a stop: July and August keep their sums', async () => {
    await inside(() => order('2026-06-12'))
    expect(await total('2026-06-01', '2026-09-30')).toBe(1100)
  })
  it('old orders that were all read later take the place of the sum', async () => {
    await inside(async () => { await order('2026-07-10', { readLate: 90 }); await order('2026-07-10', { readLate: 90 }) })
    expect((await days('2026-07-10', '2026-07-10'))['2026-07-10']).toEqual({ sales: 200, pieces: 2, orders: 2, from: 'order' })
  })
})

describe('days that Nexus reads as they come', () => {
  it('🔴 count the orders alone, also when the report of the channel says more', async () => {
    await inside(async () => { await report('2026-09-01', 3); await report('2026-09-05', 1); await report('2026-09-03', 1) })
    // 3 September: the report puts a late evening on another day than the orders. It is no second sale.
    expect(await total('2026-09-01', '2026-09-30')).toBe(200)
  })
  it('🔴 the same for the newest days, which have no later order yet', async () => {
    const day = (ago: number) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 10)
    await inside(async () => { await order(day(4)); await report(day(4), 1); await report(day(2), 1) })
    expect(await total(day(5), day(0))).toBe(100)
  })
  it('another market of the same channel is asked for itself', async () => {
    await inside(async () => { await db().marketplace.upsert({ where: { id: 'test-de' }, update: {}, create: { id: 'test-de', channel: 'AMAZON', code: 'DE', name: 'Amazon DE', region: 'EU', currency: 'EUR', language: 'de', vatRate: 22 } }); await report('2026-09-05', 1, { marketplace: 'DE' }) })
    expect((await days('2026-09-05', '2026-09-05'))['2026-09-05']).toMatchObject({ sales: 200, from: 'order+sum' })
  })
})

describe('what is left of a day total (pure)', () => {
  const row = { pieces: 4, paid: 48_800, orders: 3, heldPieces: 0, heldOrders: 0, dayPieces: 6, heldDayPieces: 0 }
  it('takes off what is held, to the cent, and never less than nothing', () => {
    expect(lessHeld(row)).toBe(row)
    expect(lessHeld({ ...row, heldPieces: 1, heldOrders: 1, heldDayPieces: 1 })).toMatchObject({ pieces: 3, paid: 36_600, orders: 2 })
    expect(lessHeld({ ...row, heldPieces: 5, heldOrders: 2, heldDayPieces: 5 })).toBeNull()
  })
  it('is nothing when the orders hold as many pieces as the whole day, also under other SKUs', () => {
    expect(lessHeld({ ...row, heldDayPieces: 6 })).toBeNull()
  })
})
