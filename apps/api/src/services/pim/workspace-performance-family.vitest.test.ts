/**
 * The studio's Performance of ONE channel, on real SQL. Three false "no orders": a family (the orders are on its
 * variants), a store (its orders carry no marketplace, the page asks for GLOBAL) and eBay (its orders never say the
 * site). In-process PostgreSQL with the generated schema; every id and amount is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { getWorkspacePerformance } from './workspace-observations.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const ids: Record<string, string> = {}, account: Record<string, string> = {}

beforeAll(() => scoped(async () => {
  for (const [channel, code] of [['AMAZON', 'IT'], ['AMAZON', 'DE'], ['EBAY', 'IT'], ['SHOPIFY', 'GLOBAL']]) {
    await prisma.marketplace.create({ data: { channel, code, name: code, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } as never })
    account[channel] ??= (await prisma.channelConnection.create({ data: { channelType: channel, accountLabel: channel, isActive: true, isPrimary: true, externalAccountId: `FAKE-${channel}` } as never })).id
  }
  const product = async (key: string, parentId?: string) => { ids[key] = (await prisma.product.create({ data: { sku: `PERF-${key}`, name: key, basePrice: 10, parentId, isParent: !parentId } as never })).id }
  await product('parent'); await product('a', ids.parent); await product('b', ids.parent); await product('other')
  let n = 0
  // `price` is one piece; eBay's lines hold the price of the whole line. The order's total is the true sum of both.
  const order = (channel: string, marketplace: string | null, lines: Array<[string, number]>, more = {}) => prisma.order.create({ data: {
    channel, channelOrderId: `PERF-${++n}`, marketplace, channelConnectionId: account[channel], status: 'SHIPPED', currencyCode: 'EUR', totalPrice: lines.reduce((sum, [, quantity]) => sum + 10 * quantity, 0) + (channel === 'EBAY' ? 7 : 0), customerName: 'Test', customerEmail: 't@example.test',
    shippingAddress: {}, purchaseDate: new Date(Date.now() - 3 * 86_400_000), items: { create: lines.map(([key, quantity]) => ({ sku: `PERF-${key}`, quantity, price: channel === 'EBAY' ? 10 * quantity : 10, productId: ids[key] })) }, ...more } as never })
  await order('AMAZON', 'IT', [['a', 2], ['b', 1]])
  await order('AMAZON', 'DE', [['a', 5]])
  await order('AMAZON', 'IT', [['a', 9]], { status: 'CANCELLED' })
  await order('AMAZON', 'IT', [['other', 7]])
  await order('SHOPIFY', null, [['b', 1]])
  await order('EBAY', 'EBAY-GLOBAL', [['a', 4]])
  for (const [key, price] of [['parent', 99], ['a', 10], ['b', 12]] as const)
    await prisma.channelListing.create({ data: { productId: ids[key], channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', channelConnectionId: account.AMAZON, aliasKey: '', price } as never })
}), 120_000)
afterAll(async () => { await state.db?.close?.() }, 60_000)

const read = (channel: string, marketplace: string, productId = ids.parent) => scoped(() => getWorkspacePerformance({ productId, channel, marketplace, accountId: account[channel], days: 30 }))

describe('the performance of one channel', () => {
  it('a family’s orders are its variants’; an order with two of them is one order; other markets and cancelled ones stay out', async () => {
    const p = await read('AMAZON', 'IT')
    expect(p.sales).toEqual([{ currency: 'EUR', units: 3, revenue: 30, orders: 1 }])
    expect(p.variants.map(v => [v.sku, v.units, v.revenue])).toEqual([['PERF-a', 2, [{ currency: 'EUR', amount: 20 }]], ['PERF-b', 1, [{ currency: 'EUR', amount: 10 }]]])
    // The prices of a family are its variants' range; the parent is not for sale.
    expect(p.prices).toEqual([{ id: expect.any(String), aliasKey: '', currency: 'EUR', price: 10, priceTo: 12 }])
    expect(p.inventoryAvailable).toBeNull()
  })
  it('a store’s orders carry no marketplace: they are its sales', async () => {
    expect((await read('SHOPIFY', 'GLOBAL')).sales).toEqual([{ currency: 'EUR', units: 1, revenue: 10, orders: 1 }])
  })
  it('eBay never says the site of an order: the account’s sales, each line once (its price is the whole line’s), and the page says so', async () => {
    const p = await read('EBAY', 'IT')
    expect(p.sales).toEqual([{ currency: 'EUR', units: 4, revenue: 40, orders: 1 }])
    expect(p.salesNote).toContain('the whole eBay account')
  })
  it('a variant’s own page counts the variant alone', async () => {
    const p = await read('AMAZON', 'IT', ids.b)
    expect(p.sales).toEqual([{ currency: 'EUR', units: 1, revenue: 10, orders: 1 }])
    expect(p.prices[0]).toMatchObject({ price: 12 })
    expect(p.variants).toEqual([])
  })
})
