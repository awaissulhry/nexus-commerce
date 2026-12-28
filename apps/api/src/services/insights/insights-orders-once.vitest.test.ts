/** Insights counts an order once, however many products are in it (2026-12-24: it was counted once per SKU). Real PostgreSQL (PGlite). */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), key) }) }
})
import { computeInsightsSummary } from './insights-summary.service.js'
import { refreshSalesAggregates } from '../sales-aggregate.service.js'

const inside = <T,>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const day = new Date('2026-12-10T10:00:00Z')

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const order = (id: string, status: string, skus: string[]) => database.client.order.create({ data: {
      channel: 'EBAY', marketplace: 'IT', channelOrderId: id, status, totalPrice: 90, currencyCode: 'EUR', customerName: 'Test', customerEmail: 'test@example.com',
      shippingAddress: {}, purchaseDate: day, items: { create: skus.map((sku) => ({ sku, quantity: 1, price: 30 })) } } as never })
    await order('one', 'SHIPPED', ['A', 'B', 'C'])
    await order('two', 'SHIPPED', ['A'])
    await order('cancelled', 'CANCELLED', ['A'])
    await refreshSalesAggregates({ from: new Date('2026-12-09T00:00:00Z'), to: new Date('2026-12-11T00:00:00Z') } as never)
  })
})
afterAll(() => database?.close())

it('two orders with four products are two orders', async () => {
  const filters = { window: 'custom', from: new Date('2026-12-01T00:00:00Z'), to: new Date('2026-12-31T00:00:00Z'), compare: 'none', channels: [], markets: [], brands: [] }
  const answer = await inside(() => computeInsightsSummary(filters as never))
  expect(answer.totals.orders.current).toBe(2)
  expect(answer.totals.units.current).toBe(4)
  const ebay = await inside(() => computeInsightsSummary({ ...filters, channels: ['EBAY'], markets: ['IT'] } as never))
  expect(ebay.totals.orders.current).toBe(2)
  const other = await inside(() => computeInsightsSummary({ ...filters, channels: ['AMAZON'] } as never))
  expect(other.totals.orders.current).toBe(0)
})
