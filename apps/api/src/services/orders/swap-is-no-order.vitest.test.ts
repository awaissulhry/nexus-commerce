/**
 * The parcel of a swap is an order of its own for the pick list and the label, but nobody bought it: every page that says how many orders
 * a buyer has, or how many pieces were sold, leaves it out, as Insights does. Real SQL (PGlite, production schema and policies).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inside, returnsShop, sizedJacket } from '../../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
import { linkOrdersWithoutCustomer, refreshCustomerCache } from '../customer-cache.service.js'
import { buyersList } from '../customers/buyers.js'
import { outboundOrderExtras } from '../fulfillment/outbound-order-extras.service.js'
import { rangeOfDays } from '../numbers/period.js'
import { readingContext, readSales } from '../numbers/sales.js'
import { getProductAnalytics, getProductTrend } from '../product-analytics.service.js'
import { salesRollupCte } from '../products/sales-rollup.js'
import { computeReturnsIntelligence } from '../returns-intelligence.service.js'
import { refreshSalesAggregates } from '../sales-aggregate.service.js'
import { buyerProfile } from './buyer-profile.js'
import { readFacts } from './order-facts.js'
import { listOrders } from './order-read.service.js'
import { orderReport } from './order-report.service.js'
import { orderWindow } from './order-window.js'

const EMAIL = 'swapper@example.test'
const viewer = { can: () => true, seesMoney: true, userId: 'user-1' } as never
let shop: Awaited<ReturnType<typeof returnsShop>>
let first: { id: string }
let customerId: string

beforeAll(async () => {
  database = await formulaDatabase()
  shop = await returnsShop(database)
  await sizedJacket(database, { M: 5, L: 5 })
  first = await shop.order({ channel: 'SHOPIFY', customerEmail: EMAIL, items: { create: [{ id: 'bought', sku: 'TEST-JACKET-M', productId: 'jacket-M', quantity: 1, price: '100.00' }] } })
  const back = await shop.ret({ id: first.id, channel: 'SHOPIFY' }, {}, { sku: 'TEST-JACKET-M', productId: 'jacket-M', orderItemId: 'bought' })
  // As the desk makes it (returns/desk/swap.ts, sendSwap).
  await shop.order({ channel: 'MANUAL', channelOrderId: 'SWAP-TEST-L', status: 'PROCESSING', totalPrice: '0', customerEmail: EMAIL, purchaseDate: new Date(), replacesReturnId: back, items: { create: [{ id: 'new-size', sku: 'TEST-JACKET-L', productId: 'jacket-L', quantity: 1, price: '0' }] } })
  await inside(() => linkOrdersWithoutCustomer())
  customerId = (await inside(() => shop.db.order.findUniqueOrThrow({ where: { id: first.id }, select: { customerId: true } }))).customerId!
  await inside(() => refreshCustomerCache(customerId))
}, 180_000)
afterAll(async () => { await database?.close() }, 60_000)

describe('a buyer who swapped a size bought once', () => {
  it('🔴 Orders › Buyers, and the numbers kept on the buyer', async () => {
    const kept = await inside(() => database.client.customer.findUniqueOrThrow({ where: { id: customerId } }))
    expect(kept).toMatchObject({ totalOrders: 1, channelOrderCounts: { SHOPIFY: 1 } })
    const { rows } = await inside(() => buyersList({}, { seesMoney: true }))
    expect(rows.find((r) => r.id === customerId)).toMatchObject({ orders: 1 })
  })
  it('🔴 the order window, the order list and Outbound: it is their first order', async () => {
    expect((await inside(() => orderWindow(first.id, viewer)))!.buyer).toMatchObject({ otherOrders: 0 })
    const { orders } = await inside(() => listOrders({})) as { orders: Array<{ id: string; customerOrderCount: number }> }
    expect(orders.find((o) => o.id === first.id)).toMatchObject({ customerOrderCount: 1 })
    const order = await inside(() => database.client.order.findUniqueOrThrow({ where: { id: first.id }, include: { items: true, shipments: true } }))
    expect((await inside(() => outboundOrderExtras(order as never))).order).toMatchObject({ repeatBuyer: { otherOrders: 0 } })
  })
  it('🔴 what one buyer bought: the parcel at 0 does not halve the average', async () => {
    expect(await inside(() => buyerProfile(EMAIL))).toMatchObject({ orderCount: 1, paidOrders: 1, aov: 100, returnsCount: 1, channels: { SHOPIFY: 1 } })
  })
  it('🔴 Products: the new size is not sold a second time', async () => {
    const [row] = await inside(() => database.client.$queryRaw<Array<{ units: unknown; revenueCents: unknown }>>`WITH ${salesRollupCte(['jacket'], new Date(Date.now() - 40 * 86_400_000), new Date(Date.now() + 60_000))} SELECT * FROM salesq`)
    expect([Number(row.units), Number(row.revenueCents)]).toEqual([1, 10_000])
  })
  it('🔴 Claude\'s order report: one order, and one return of one order', async () => {
    expect(await inside(() => orderReport('orders'))).toMatchObject({ total: 1, byStatus: { DELIVERED: 1 }, byChannel: { SHOPIFY: 1 }, salesByCurrency: { EUR: 100 } })
    expect(await inside(() => orderReport('returns'))).toMatchObject({ total: 1, returnRatePct: 100 })
    expect((await inside(() => orderReport('sync-health')) as { channels: Array<{ channel: string }> }).channels.map((c) => c.channel)).toEqual(['SHOPIFY'])
  })
  it('🔴 who sends back a lot: one return of one order is all of it, not the half', async () => {
    const { serialReturners } = await inside(() => computeReturnsIntelligence())
    expect(serialReturners.find((r) => r.email === EMAIL)).toMatchObject({ orderCount: 1, returnCount: 1, returnRatePct: 100 })
  })
  describe('the sums per day (DailySalesAggregate)', () => {
    const now = new Date()
    const month = new Date(now.getTime() - 30 * 86_400_000)
    beforeAll(() => inside(async () => { await refreshSalesAggregates({ from: new Date(now.getTime() - 60 * 86_400_000), to: now }) }))
    it('🔴 keep the piece, because it left the shelf (the forecast reads it), and count no order for it', async () => {
      const rows = await inside(() => database.client.dailySalesAggregate.findMany({ orderBy: { sku: 'asc' }, select: { sku: true, channel: true, unitsSold: true, ordersCount: true } }))
      expect(rows).toEqual([{ sku: 'TEST-JACKET-L', channel: 'MANUAL', unitsSold: 1, ordersCount: 0 }, { sku: 'TEST-JACKET-M', channel: 'SHOPIFY', unitsSold: 1, ordersCount: 1 }])
    })
    it('🔴 the Performance page: sold is what was bought; the days of stock count every piece that leaves', async () => {
      const page = (await inside(() => getProductAnalytics(database.client as never, 'jacket', 60)))!
      expect(page.sales).toMatchObject({ totalUnits: 1, totalOrders: 1, totalRevenue: 100 })
      expect(page.sales.byChannel.map((c) => [c.channel, c.units, c.orders])).toEqual([['SHOPIFY', 1, 1]])
      expect(page.variants.map((v) => [v.sku, v.units])).toEqual([['TEST-JACKET-M', 1], ['TEST-JACKET-L', 0]])
      expect(page.inventory.daysOfInventory).toBe(Math.round(page.inventory.totalAvailable! / (2 / 60)))
      const alone = (await inside(() => getProductAnalytics(database.client as never, 'jacket-L', 60)))!
      expect(alone.sales).toMatchObject({ totalUnits: 0, totalOrders: 0, byChannel: [] })
      expect((await inside(() => getProductTrend(database.client as never, 'jacket', 60))).reduce((n, day) => n + day.units, 0)).toBe(1)
      expect(await inside(() => getProductTrend(database.client as never, 'jacket-L', 60))).toEqual([])
    })
    it('🔴 Insights: a day with nothing but the parcel of a swap has no sale', async () => {
      const key = (at: Date) => at.toISOString().slice(0, 10)
      const lines = await inside(async () => readSales(rangeOfDays(key(new Date(month.getTime() - 30 * 86_400_000)), key(now), 'Europe/Rome'), await readingContext()))
      expect(lines.map((l) => [l.channel, l.sku, l.pieces])).toEqual([['SHOPIFY', 'TEST-JACKET-M', 1]])
    })
  })
})

it('🔴 the parcel of a company: nobody makes an invoice for it, so nobody is asked for a tax code', async () => {
  const email = 'company@example.test'
  await inside(async () => {
    await database.client.accountSettings.create({ data: { businessName: 'Test shop', country: 'IT', timezone: 'Europe/Rome', currency: 'EUR' } as never })
    await database.client.customer.create({ data: { id: 'company', email, name: 'Prova Srl', fiscalKind: 'B2B' } as never })
  })
  // The first order has its invoice.
  const bought = await shop.order({ channel: 'SHOPIFY', customerEmail: email, fiscalKind: 'B2B' })
  await inside(() => database.client.fiscalInvoice.create({ data: { orderId: bought.id, fiscalYear: 2026, sequenceNumber: 1, invoiceNumber: '00001/2026', issuedAt: new Date() } }))
  const back = await shop.ret(bought)
  const swap = await shop.order({ channel: 'MANUAL', channelOrderId: 'SWAP-TEST-COMPANY', status: 'PROCESSING', totalPrice: '0', customerEmail: email, replacesReturnId: back, items: { create: [{ sku: 'TEST-JACKET-L', productId: 'jacket-L', quantity: 1, price: '0' }] } })
  await inside(() => linkOrdersWithoutCustomer())
  // The marks of the buyer stand on the parcel too: that is how it became "a company without a tax code".
  await inside(() => database.client.order.update({ where: { id: swap.id }, data: { fiscalKind: 'B2B' } }))
  expect.soft((await inside(() => readFacts({ id: swap.id }))).facts.get(swap.id)!.facts.taxMissing).toBe(false)
  expect.soft((await inside(() => orderWindow(swap.id, viewer)))!.buyer.tax.missing).toEqual([])
  expect.soft((await inside(() => buyersList({ view: 'tax' }, { seesMoney: true }))).rows.map((r) => r.id)).not.toContain('company')
  // An order that they buy is asked for it, as always.
  const next = await shop.order({ channel: 'SHOPIFY', status: 'PROCESSING', customerEmail: email, customerId: 'company', fiscalKind: 'B2B' })
  expect((await inside(() => readFacts({ id: next.id }))).facts.get(next.id)!.facts.taxMissing).toBe(true)
  expect((await inside(() => buyersList({ view: 'tax' }, { seesMoney: true }))).rows.find((r) => r.id === 'company')).toMatchObject({ taxOrder: { id: next.id } })
}, 30_000)
