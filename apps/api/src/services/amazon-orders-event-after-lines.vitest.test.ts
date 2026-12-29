/**
 * Easy send PR 3 — an Amazon order tells the open pages about itself only once it is complete.
 *
 * The Ship queue re-reads on `order.created` / `order.updated`. Its Ready / Waiting split is made from the order's lines
 * and its stock holds, so an event sent before they are saved shows an order with no lines. The event must still go out
 * when a line, the line read or the hold fails: the order itself is saved, and the page must show it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  findUnique: vi.fn(), upsert: vi.fn(), itemUpsert: vi.fn(), fetchOrders: vi.fn(), fetchOrderItems: vi.fn(),
  reserveOpenOrder: vi.fn(), resolveLocationByCode: vi.fn(), publish: vi.fn(), steps: [] as string[],
}))

vi.mock('../db.js', () => {
  const order = { findUnique: m.findUnique, upsert: m.upsert, updateMany: vi.fn(async () => ({ count: 1 })) }
  const tx = { order, $queryRaw: async () => [{ workspaceId: 'ws-test' }], $executeRaw: async () => 0 }
  return { default: {
    marketplace: { findMany: async () => [{ marketplaceId: 'MKT-ON' }] },
    order, orderItem: { upsert: m.itemUpsert }, stockReservation: { count: async () => 0 },
    $transaction: async (work: (t: typeof tx) => Promise<unknown>) => work(tx),
  } }
})
vi.mock('./marketplaces/amazon.service.js', () => ({
  AmazonService: class { isConfigured = async () => true; fetchOrders = m.fetchOrders; fetchOrderItems = m.fetchOrderItems; fetchOrderById = vi.fn() },
}))
vi.mock('../lib/amazon-sp-client.js', () => ({ amazonAccount: async () => ({ id: 'acct-A' }), amazonSpClient: vi.fn() }))
vi.mock('./listings/channel-sku-inbound.js', () => ({ matchInboundSku: async () => ({ productId: 'p1', problem: null }) }))
vi.mock('./sales-aggregate.service.js', () => ({ recordOrderItem: vi.fn() }))
vi.mock('./stock-level.service.js', () => ({
  reserveOpenOrder: m.reserveOpenOrder, consumeOpenOrder: vi.fn(async () => 0), resolveLocationByCode: m.resolveLocationByCode,
  unitsPerProduct: (items: Array<{ productId: string; quantity: number; sku: string }>) => items.map((it) => ({ ...it, lines: [it] })),
}))
vi.mock('./order-events.service.js', () => ({ publishOrderEvent: m.publish }))
vi.mock('./customer-cache.service.js', () => ({ linkAndRefreshCustomerForOrder: vi.fn(async () => undefined) }))
vi.mock('../utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

const { amazonOrdersService } = await import('./amazon-orders.service.js')

const RAW = {
  AmazonOrderId: '404-1111111-2222222', PurchaseDate: '2026-12-22T10:00:00Z', LastUpdateDate: '2026-12-22T10:00:00Z',
  OrderStatus: 'Unshipped', FulfillmentChannel: 'MFN', MarketplaceId: 'APJ6JRA9NG5V4', OrderTotal: { Amount: '31.98', CurrencyCode: 'EUR' },
}
const line = (id: string) => ({ OrderItemId: id, SellerSKU: `SKU-${id}`, QuantityOrdered: 1, ItemPrice: { Amount: '15.99' } })

/** One sync; answers its summary once the event is out, with everything that came before it (a tick later: no second one). */
const sync = async () => {
  const summary = await amazonOrdersService.syncNewOrders(new Date('2026-12-22T00:00:00Z'))
  await vi.waitFor(() => expect(m.publish).toHaveBeenCalled())
  await new Promise((resolve) => setTimeout(resolve, 0))
  return summary
}

beforeEach(() => {
  vi.clearAllMocks()
  m.steps.length = 0
  m.fetchOrders.mockResolvedValue([RAW])
  m.fetchOrderItems.mockResolvedValue([line('L1'), line('L2')])
  m.findUnique.mockResolvedValue(null)
  m.upsert.mockResolvedValue({ id: 'order-1', status: 'PROCESSING', channelConnectionId: 'acct-A' })
  // Each write takes a moment, as a database does: an event sent early gets ahead of it.
  const slow = (step: (args: never) => string) => async (args: never) => { await new Promise((r) => setTimeout(r, 5)); m.steps.push(step(args)); return { id: 'line', productId: 'p1', sku: (args as { create?: { sku?: string } }).create?.sku } }
  m.itemUpsert.mockImplementation(slow((a: { create: { externalLineItemId: string } }) => `line ${a.create.externalLineItemId}`))
  m.reserveOpenOrder.mockImplementation(slow(() => 'hold'))
  m.resolveLocationByCode.mockResolvedValue('loc-it')
  m.publish.mockImplementation((event: { type: string }) => { m.steps.push(event.type) })
})

describe('the order event goes out once the order is complete', () => {
  it('a new order: after its last line and its stock holds, once', async () => {
    await sync()
    expect(m.steps).toEqual(['line L1', 'line L2', 'hold', 'hold', 'order.created'])
    expect(m.publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'order.created', orderId: 'order-1', channel: 'AMAZON', channelOrderId: RAW.AmazonOrderId, totalPriceCents: 3198 }))
  })

  it('an order Nexus already has: order.updated, also last, with the stored status', async () => {
    m.findUnique.mockResolvedValue({ id: 'order-1', status: 'PENDING' })
    await sync()
    expect(m.steps.at(-1)).toBe('order.updated')
    expect(m.steps.filter((s) => s.startsWith('order.'))).toHaveLength(1)
    expect(m.publish).toHaveBeenCalledWith(expect.objectContaining({ type: 'order.updated', orderId: 'order-1', status: 'PROCESSING' }))
  })
})

describe('a failure on the way never loses the event', () => {
  it('one line fails: the event still goes out, after the other line', async () => {
    m.itemUpsert.mockRejectedValueOnce(new Error('line refused'))
    const summary = await sync()
    expect(summary.itemsFailed).toBe(1)
    expect(m.steps).toEqual(['line L2', 'hold', 'order.created'])
  })

  it('Amazon does not answer the line read: the order counts as failed, the event goes out once', async () => {
    m.fetchOrderItems.mockRejectedValue(new Error('429'))
    const summary = await sync()
    expect(summary.ordersFailed).toBe(1)
    expect(m.steps).toEqual(['order.created'])
  })

  it('the stock phase breaks: the order counts as failed, the event goes out once', async () => {
    m.resolveLocationByCode.mockRejectedValue(new Error('database gone'))
    const summary = await sync()
    expect(summary.ordersFailed).toBe(1)
    expect(m.steps).toEqual(['line L1', 'line L2', 'order.created'])
  })
})

describe('which markets are read', () => {
  it('🔴 a reading that names no market (a notice of Amazon) means the markets that are switched on; a named one stays', async () => {
    await sync()
    expect(m.fetchOrders).toHaveBeenLastCalledWith(expect.objectContaining({ marketplaceIds: ['MKT-ON'] }))
    await amazonOrdersService.syncNewOrders(new Date('2026-12-22T00:00:00Z'), { marketplaceIds: ['MKT-A'] })
    expect(m.fetchOrders).toHaveBeenLastCalledWith(expect.objectContaining({ marketplaceIds: ['MKT-A'] }))
    await amazonOrdersService.syncNewOrders(new Date('2026-12-22T00:00:00Z'), { marketplaceId: 'MKT-B' })
    expect(m.fetchOrders.mock.lastCall![0]).not.toHaveProperty('marketplaceIds', ['MKT-ON'])
  })
})
