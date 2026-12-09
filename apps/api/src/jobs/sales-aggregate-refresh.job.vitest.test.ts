/**
 * Replenishment plan B1 (R9): the nightly sales refresh puts Shopify and Etsy
 * orders into DailySalesAggregate and takes cancelled orders out, over the
 * last 35 days. Real SQL (PGlite with the production schema).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return {
    default: new Proxy({}, {
      get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property),
    }),
  }
})

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const DAY = 86_400_000
const SKU = `TEST-B1-${randomUUID().slice(0, 8)}`

async function anOrder(channel: string, quantity: number, daysAgo: number, status = 'PENDING') {
  return inside(async () => {
    const order = await db().order.create({
      data: {
        channel, channelOrderId: randomUUID(), totalPrice: '20.00', customerName: 'Test', customerEmail: 'test@example.invalid',
        shippingAddress: {}, status, marketplace: 'IT', purchaseDate: new Date(Date.now() - daysAgo * DAY),
      },
    })
    await db().orderItem.create({ data: { orderId: order.id, sku: SKU, quantity, price: '10.00' } })
    return order.id as string
  })
}

const units = () => inside(async () => {
  const rows = await db().dailySalesAggregate.findMany({ where: { sku: SKU }, select: { channel: true, unitsSold: true } })
  const out: Record<string, number> = {}
  for (const r of rows) out[r.channel] = (out[r.channel] ?? 0) + r.unitsSold
  return out
})

beforeAll(async () => {
  database = await formulaDatabase()
})
afterAll(async () => {
  await database?.close?.()
})

describe('sales-aggregate-refresh (Replenishment B1)', () => {
  it('adds Shopify and Etsy sales, leaves cancelled orders out, and stops at 35 days', async () => {
    await anOrder('SHOPIFY', 2, 1)
    await anOrder('ETSY', 3, 10)
    await anOrder('SHOPIFY', 7, 2, 'CANCELLED')
    await anOrder('ETSY', 9, 40)
    expect(await units()).toEqual({})
    const { runSalesAggregateRefreshOnce } = await import('./sales-aggregate-refresh.job.js')
    await inside(() => runSalesAggregateRefreshOnce())
    expect(await units()).toEqual({ SHOPIFY: 2, ETSY: 3 })
  })

  it('an order cancelled after it was counted is taken out on the next night', async () => {
    const order = await anOrder('SHOPIFY', 4, 3)
    const { runSalesAggregateRefreshOnce } = await import('./sales-aggregate-refresh.job.js')
    await inside(() => runSalesAggregateRefreshOnce())
    expect((await units()).SHOPIFY).toBe(6)
    await inside(() => db().order.update({ where: { id: order }, data: { status: 'CANCELLED' } }))
    await inside(() => runSalesAggregateRefreshOnce())
    expect((await units()).SHOPIFY).toBe(2)
  })
})
