/**
 * Every report of Insights gives the same sales, and they are right (24 December 2026). Before, seven pages gave seven
 * numbers: some left the VAT in, some counted cancelled orders, some added pounds to euros, the last day of own dates was
 * lost, the ads were counted once per campaign, keyword and ad, and Amazon's refunds were 0.
 *
 * The shop and its sums by hand: test-support/numbers-shop.ts. Real SQL (PGlite, production schema).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inShop, numbersShop } from '../../test-support/numbers-shop.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))

const { parseInsightsFilters } = await import('./index.js')
const { computeInsightsSummary } = await import('./insights-summary.service.js')
const { computeInsightsBreakdown } = await import('./insights-breakdown.service.js')
const { computeSalesReport } = await import('./insights-sales.service.js')
const { computeProfitReport } = await import('./insights-profit.service.js')
const { computeTopSKUs } = await import('./insights-top-skus.service.js')
const { computeProductReport } = await import('./insights-products.service.js')
const { computeCustomerReport } = await import('./insights-customers.service.js')
const { computeFiscalReport } = await import('./insights-fiscal.service.js')
const { computeInventoryReport } = await import('./insights-inventory.service.js')

const october = (more: Record<string, string> = {}) => parseInsightsFilters({ query: { window: 'custom', from: '2026-10-01', to: '2026-10-31', compare: 'none', ...more } } as never)
const sum = <T>(rows: T[], of: (row: T) => number) => Math.round(rows.reduce((s, r) => s + of(r), 0) * 100) / 100

beforeAll(async () => { database = await formulaDatabase(); await numbersShop(database) }, 180_000)
afterAll(async () => { await database?.close() }, 60_000)

describe('one sum for sales', () => {
  it('🔴 every report says 600.00 for October: no VAT, no cancelled order, pounds turned into euro, 31 October in', async () => {
    await inShop(async () => {
      const f = october()
      const [summary, breakdown, sales, profit, fiscal, products, top, customers] = await Promise.all([
        computeInsightsSummary(f), computeInsightsBreakdown(f), computeSalesReport(f), computeProfitReport(f), computeFiscalReport(f), computeProductReport(f), computeTopSKUs(f, 50), computeCustomerReport(f)])
      expect({
        summary: summary.totals.revenue.current, days: sum(summary.spark, (d) => d.revenue), breakdown: sum(breakdown.byChannel, (c) => c.revenue), markets: sum(breakdown.byMarket, (c) => c.revenue),
        sales: sales.totals.revenue, trend: sum(sales.trend, (d) => d.revenue), profit: profit.totals.revenue, fiscal: fiscal.totals.netRevenue, products: sum(products.rows, (r) => r.revenue), top: sum(top, (r) => r.revenue),
        customers: customers.totals.revenueNew + customers.totals.revenueReturning,
      }).toEqual({ summary: 600, days: 600, breakdown: 600, markets: 600, sales: 600, trend: 600, profit: 600, fiscal: 600, products: 600, top: 600, customers: 600 })
      expect([summary.totals.orders.current, sales.totals.orders, sum(breakdown.byChannel, (c) => c.orders)]).toEqual([7, 7, 7])
      expect([summary.totals.units.current, sales.totals.units]).toEqual([9, 9])
    })
  })

  it('🔴 a brand and a type get the lines that are theirs, not the whole order', async () => {
    const sales = await inShop(() => computeSalesReport(october()))
    expect(sales.byBrand.map((b) => [b.key, b.revenue, b.units]).sort()).toEqual([['Alfa', 500, 8], ['Beta', 100, 1]])
    expect(sales.byProductType.map((b) => [b.key, b.revenue]).sort()).toEqual([['GLOVES', 100], ['JACKET', 500]])
  })

  it('🔴 one day of own dates is a day, not nothing', async () => {
    const sales = await inShop(() => computeSalesReport(october({ from: '2026-10-31', to: '2026-10-31' })))
    expect(sales.totals).toMatchObject({ revenue: 200, orders: 1, units: 2 })
  })
})

describe('one sum for profit', () => {
  it('🔴 ads count once, refunds are the money that went back, and a missing cost is not 0', async () => {
    const { totals, notCounted, bySku, lossMakers } = await inShop(() => computeProfitReport(october()))
    // Fees: A1 15.00 real; 15 % of 244.00, 119.00 and 120.00; 12 % of 122.00 on eBay.
    expect(totals).toMatchObject({ revenue: 600, refunds: 150, adSpend: 10, fees: 102.09, cogs: 238 })
    // beta has no cost: its 100.00 less its fees of 18.30 is in no profit.
    expect(notCounted).toMatchObject({ skus: 1, revenue: 100, amount: 81.7 })
    expect(totals.netProfit).toBe(18.21)
    expect(bySku.find((r) => r.sku === 'TEST-BETA-L')).toMatchObject({ cogs: null, grossProfit: null, marginPct: null })
    expect(lossMakers).toEqual([])
  })

  it('🔴 the channels add up to the total', async () => {
    const { totals, byChannel } = await inShop(() => computeProfitReport(october()))
    expect(sum(byChannel, (c) => c.netProfit ?? 0)).toBe(totals.netProfit)
    expect(sum(byChannel, (c) => c.refunds)).toBe(150)
  })
})

describe('tax', () => {
  it('🔴 a German order has German VAT, and the choice of a channel counts', async () => {
    await inShop(async () => {
      const all = await computeFiscalReport(october())
      expect(all.ossByCountry).toEqual([expect.objectContaining({ country: 'DE', orderCount: 1, taxableBase: 100, vatAmount: 19 })])
      // Italy: sales 400.00 less refunds 150.00. The VAT goes back with the money.
      expect(all.ivaByRate.map((r) => [r.ratePct, r.taxableBase, r.vatAmount]).sort()).toEqual([[19, 100, 19], [20, 100, 20], [22, 250, 55]])
      const ebay = await computeFiscalReport(october({ channels: 'EBAY' }))
      expect(ebay.totals).toMatchObject({ grossRevenue: 122, vatCollected: 22, netRevenue: 100, refundsValue: 50 })
    })
  })
})

describe('numbers that were made up', () => {
  it('🔴 no cost of a sold-out product is guessed, and products bought together show their real sales', async () => {
    const inventory = await inShop(() => computeInventoryReport(october()))
    expect(inventory.totals.stockoutCostEstimate).toBeNull()
    const { pairs } = await inShop(() => computeProductReport(october()))
    expect(pairs).toEqual([{ skuA: 'TEST-ALFA-M', skuB: 'TEST-BETA-L', count: 1, revenue: 200 }])
  })
})

describe('new and returning buyers', () => {
  it('🔴 a buyer without a customer card is new when their first order lies in these days, whatever the letters of the address', async () => {
    const again = (id: string, customerEmail: string, at: string) => inShop(() => (database.client as any).order.create({ data: { id, channel: 'SHOPIFY', channelOrderId: `TEST-${id}`, purchaseDate: new Date(at), totalPrice: '122.00', currencyCode: 'EUR', status: 'DELIVERED', customerName: 'Test Buyer', customerEmail, shippingAddress: { countryCode: 'IT' }, items: { create: [{ sku: 'TEST-ALFA-M', quantity: 1, price: '122.00' }] } } }))
    // The buyer of A1 bought before; nobody has a card in this shop.
    await again('OLD', 'A1@Example.test', '2026-03-01T10:00:00Z')
    try {
      const { totals } = await inShop(() => computeCustomerReport(october()))
      expect(totals).toMatchObject({ activeCustomers: 7, newCustomers: 6, returningCustomers: 1, revenueReturning: 100 })
    } finally { await inShop(() => (database.client as any).order.delete({ where: { id: 'OLD' } })) }
  })
})
