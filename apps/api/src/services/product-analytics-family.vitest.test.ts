/**
 * The studio's Performance page, on a family. Sales, stock and prices are kept per VARIANT, so a read of the parent row
 * alone said "Available 0" and no sales while the variants held stock and sold. And money of two currencies is never one
 * number. In-process PostgreSQL with the generated schema; every id and amount is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { getProductAnalytics, getProductTrend, revenuePerCurrency, salesCurrency } from './product-analytics.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const day = (ago: number) => new Date(`${new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`)
const ids: Record<string, string> = {}

beforeAll(() => scoped(async () => {
  for (const [channel, code, currency] of [['AMAZON', 'IT', 'EUR'], ['AMAZON', 'UK', 'GBP'], ['EBAY', 'IT', 'EUR'], ['EBAY', 'DE', 'EUR']])
    await prisma.marketplace.create({ data: { channel, code, name: code, currency, region: 'EU', language: 'en', languages: ['en'] } as never })
  const amazon = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'one', isActive: true } as never })).id
  const product = async (key: string, sku: string, parentId?: string) => { ids[key] = (await prisma.product.create({ data: { sku, name: sku, basePrice: 10, parentId, isParent: !parentId && key === 'parent' } as never })).id }
  await product('parent', 'FAM')
  await product('red', 'FAM-RED', ids.parent)
  await product('blue', 'FAM-BLUE', ids.parent)
  await product('alone', 'ALONE')
  await product('unsold', 'UNSOLD')

  const sale = (sku: string, channel: string, marketplace: string, ago: number, unitsSold: number, grossRevenue: number, more = {}) =>
    prisma.dailySalesAggregate.create({ data: { sku, channel, marketplace, day: day(ago), unitsSold, grossRevenue, ordersCount: 1, ...more } as never })
  await sale('FAM-RED', 'AMAZON', 'IT', 3, 2, 20)
  await sale('FAM-BLUE', 'AMAZON', 'IT', 3, 1, 10, { isStockOut: true })
  await sale('FAM-RED', 'AMAZON', 'UK', 5, 1, 8, { isStockOut: true })
  await sale('FAM-BLUE', 'AMAZON', 'UK', 3, 1, 9, { isStockOut: true })
  await sale('FAM-RED', 'EBAY', 'EBAY-GLOBAL', 9, 4, 44)
  await sale('ALONE', 'AMAZON', 'IT', 2, 1, 10)

  // One order holds both variants.
  await prisma.order.create({ data: { channel: 'AMAZON', channelOrderId: 'TEST-1', marketplace: 'IT', status: 'SHIPPED', currencyCode: 'EUR', totalPrice: 30, customerName: 'Test', customerEmail: 't@example.test', shippingAddress: {}, purchaseDate: day(3),
    items: { create: [{ sku: 'FAM-RED', quantity: 2, price: 10, productId: ids.red }, { sku: 'FAM-BLUE', quantity: 1, price: 10, productId: ids.blue }] } } as never })

  const warehouse = (await prisma.stockLocation.create({ data: { code: 'MAIN', name: 'Main', type: 'WAREHOUSE' } as never })).id
  const fba = (await prisma.stockLocation.create({ data: { code: 'FBA', name: 'Amazon', type: 'AMAZON_FBA' } as never })).id
  for (const [productId, locationId, quantity] of [[ids.red, warehouse, 5], [ids.red, fba, 3], [ids.blue, warehouse, 0], [ids.alone, warehouse, 7]] as const)
    await prisma.stockLevel.create({ data: { productId, locationId, quantity, reserved: 0, available: quantity } as never })

  const listing = (productId: string, marketplace: string, price: number | null) => prisma.channelListing.create({ data: { productId, channel: 'AMAZON', marketplace, region: marketplace, channelMarket: `AMAZON_${marketplace}`, channelConnectionId: amazon, aliasKey: '', price } as never })
  await listing(ids.parent, 'IT', 99)
  await listing(ids.red, 'IT', 10); await listing(ids.blue, 'IT', 12)
  await listing(ids.red, 'UK', null); await listing(ids.blue, 'UK', null)
}), 120_000)
afterAll(async () => { await state.db?.close?.() }, 60_000)

describe('the performance of a family', () => {
  it('counts the variants: units, one order per order, and stock (own and at Amazon)', async () => {
    const a = (await scoped(() => getProductAnalytics(prisma as never, ids.parent)))!
    expect(a.variantCount).toBe(2)
    expect(a.sales).toMatchObject({ totalUnits: 9, avgDailyUnits: 0.3 })
    expect(a.sales.byChannel.find(c => c.channel === 'AMAZON' && c.marketplace === 'IT')).toMatchObject({ units: 3, orders: 1, currency: 'EUR' })
    expect(a.inventory).toMatchObject({ totalAvailable: 8, ownAvailable: 5, amazonAvailable: 3, daysOfInventory: 27 })
    expect(a.variants.map(v => [v.sku, v.units, v.available])).toEqual([['FAM-RED', 7, 8], ['FAM-BLUE', 2, 0]])
  })

  it('never adds pounds to euros', async () => {
    const a = (await scoped(() => getProductAnalytics(prisma as never, ids.parent)))!
    expect(a.sales.revenue).toEqual([{ currency: 'EUR', amount: 74 }, { currency: 'GBP', amount: 17 }])
    expect(a.sales.totalRevenue).toBeNull()
    expect(a.variants[0].revenue).toEqual([{ currency: 'EUR', amount: 64 }, { currency: 'GBP', amount: 8 }])
    expect((await scoped(() => getProductAnalytics(prisma as never, ids.alone)))!.sales).toMatchObject({ totalRevenue: 10, revenue: [{ currency: 'EUR', amount: 10 }] })
  })

  it('a day out of stock is one day, however many channels and variants were out', async () => {
    expect((await scoped(() => getProductAnalytics(prisma as never, ids.parent)))!.sales.stockoutDays).toBe(2)
  })

  it('prices are the variants’ range per listing, in the market’s currency; a price that is not set is not 0', async () => {
    const { currentPrices } = (await scoped(() => getProductAnalytics(prisma as never, ids.parent)))!.pricing
    expect(currentPrices).toEqual([
      { channel: 'AMAZON', marketplace: 'IT', listing: null, account: null, currency: 'EUR', price: 10, priceTo: 12 },
      { channel: 'AMAZON', marketplace: 'UK', listing: null, account: null, currency: 'GBP', price: null, priceTo: null },
    ])
  })

  it('no stock row is "not known", not 0; no sales give no days of cover', async () => {
    const a = (await scoped(() => getProductAnalytics(prisma as never, ids.unsold)))!
    expect(a.inventory).toEqual({ totalAvailable: null, ownAvailable: null, amazonAvailable: null, daysOfInventory: null, stockoutRisk: 'UNKNOWN' })
    expect(a.sales.byChannel).toEqual([])
    expect(a.variants).toEqual([])
  })

  it('the trend has every day of the window, with 0 on a day without a sale', async () => {
    const trend = await scoped(() => getProductTrend(prisma as never, ids.parent, 30))
    expect(trend).toHaveLength(30)
    expect(trend.reduce((s, p) => s + p.units, 0)).toBe(9)
    expect(trend.filter(p => p.units > 0).map(p => p.units)).toEqual([4, 1, 4])
    expect(await scoped(() => getProductTrend(prisma as never, ids.unsold, 30))).toEqual([])
  })
})

describe('salesCurrency', () => {
  const rows = [{ channel: 'EBAY', code: 'IT', currency: 'EUR' }, { channel: 'EBAY', code: 'UK', currency: 'GBP' }, { channel: 'ETSY', code: 'GLOBAL', currency: 'EUR' }]
  it('a bucket of a whole channel with two currencies is not known, never a guess', () => {
    expect(salesCurrency('EBAY', 'UK', rows)).toBe('GBP')
    expect(salesCurrency('EBAY', 'EBAY-GLOBAL', rows)).toBeNull()
    expect(salesCurrency('EBAY', 'EBAY-GLOBAL', rows.map(r => (r.code === 'UK' ? { ...r, isActive: false } : r)))).toBe('EUR')
    expect(salesCurrency('SHOPIFY', 'GLOBAL', rows)).toBeNull()
  })
  it('amounts of an unknown currency stay apart', () => {
    expect(revenuePerCurrency([{ currency: null, revenue: 5 }, { currency: 'EUR', revenue: 1.005 }, { currency: 'EUR', revenue: 2 }])).toEqual([{ currency: null, amount: 5 }, { currency: 'EUR', amount: 3.01 }])
  })
})
