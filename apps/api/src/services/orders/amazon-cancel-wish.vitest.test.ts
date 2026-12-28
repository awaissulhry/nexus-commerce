/**
 * The buyer presses Cancel on Amazon: the wish comes with the lines of the order (`getOrderItems`, `BuyerRequestedCancel`), so no call more
 * is made for it. It stops every button for many, cancels nothing by itself, and is gone when Amazon does not say it any more. Through
 * Amazon's own reader (the poll), with real SQL (PGlite, production schema, row security, two businesses). No channel is called.
 * And the hold of a late order that has no parcel yet: another business can neither set it, see it, nor end it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => (database.client as any)[p] }) }))
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/returns-app.js')).noQueue(() => vi.fn(async () => undefined)))
vi.mock('../customer-cache.service.js', () => ({ linkAndRefreshCustomerForOrder: vi.fn(async () => undefined) }))
vi.mock('../order-events.service.js', () => ({ publishOrderEvent: vi.fn() }))
const amazon = vi.hoisted(() => ({ orders: [] as unknown[], lines: {} as Record<string, unknown[]>, calls: [] as string[] }))
vi.mock('../marketplaces/amazon.service.js', () => ({ AmazonService: class {
  isConfigured = async () => true
  fetchOrders = async () => { amazon.calls.push('getOrders'); return amazon.orders }
  fetchOrderById = async () => { amazon.calls.push('getOrder'); return null }
  fetchOrderItems = async (number: string) => { amazon.calls.push('getOrderItems'); return amazon.lines[number] }
} }))
vi.mock('../../lib/amazon-sp-client.js', async (original) => ({ ...(await original<object>()), amazonAccount: async () => ({ id: 'acc-AMAZON' }), amazonSpClient: vi.fn() }))

const { withWorkspace } = await import('../../lib/workspace-context.js')
const { amazonOrdersService } = await import('../amazon-orders.service.js')
const { holdOrders, releaseOrders } = await import('../fulfillment/ship-queue-actions.service.js')
const { askFirst } = await import('./order-facts.js')
const { needsYou } = await import('./needs-you.js')

const A = 'nexus_legacy_workspace', B = 'test_business_two'
const inside = <T>(work: () => Promise<T>, workspaceId = A): Promise<T> => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const HOUR = 3_600_000
const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString()
const NUMBER = '404-7000001-0000001'
const viewer = { can: () => true, seesMoney: true, userId: 'user-1' }
/** One reading by the poll. `wish`: what Amazon says on the first line. */
async function poll(wish: unknown, over: Record<string, unknown> = {}) {
  amazon.orders = [{ AmazonOrderId: NUMBER, PurchaseDate: at(-5), LastUpdateDate: at(-1), OrderStatus: 'Unshipped', FulfillmentChannel: 'MFN', MarketplaceId: 'APJ6JRA9NG5V4', OrderTotal: { Amount: '50', CurrencyCode: 'EUR' }, LatestShipDate: at(40), ...over }]
  const line = (id: string, more: object = {}) => ({ OrderItemId: id, SellerSKU: `NO-SUCH-${id}`, QuantityOrdered: 1, ItemPrice: { Amount: '25' }, ...more })
  amazon.lines = { [NUMBER]: [line('L1', wish === undefined ? {} : { BuyerRequestedCancel: wish }), line('L2')] }
  const summary = await inside(() => amazonOrdersService.syncNewOrders(new Date(0), { marketplaceIds: ['APJ6JRA9NG5V4'] }))
  expect(summary.errors).toEqual([])
  return inside<any>(() => db().order.findFirstOrThrow({ where: { channelOrderId: NUMBER } }))
}
const why = (id: string, workspaceId = A) => inside(async () => (await askFirst([id])).get(id) ?? null, workspaceId)
const needOf = (number = NUMBER, workspaceId = A) => inside(async () => (await needsYou(viewer, {})).rows.find((row) => row.number === number)?.need ?? null, workspaceId)
const PRESSED = { IsBuyerRequestedCancel: 'true', BuyerCancelReason: 'Found cheaper somewhere else.' }

beforeAll(async () => {
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
  database = await formulaDatabase({ maxConnections: 4 })
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', 'Second business', 'active', 'test', '${B}', now())`)
  await inside(() => db().channelConnection.create({ data: { id: 'acc-AMAZON', channelType: 'AMAZON', isActive: true, authStatus: 'connected', externalAccountId: 'ext-AMAZON', displayName: 'Shop' } }))
}, 120_000)
afterAll(async () => { delete process.env.NEXUS_WORKSPACES_ENABLED; await database?.close() })
beforeEach(async () => {
  amazon.calls.length = 0
  await database.db.exec('SET session_replication_role = replica; DELETE FROM "OrderItem"; DELETE FROM "Order"; DELETE FROM "AuditLog"; SET session_replication_role = origin')
})

describe('🔴 the buyer pressed Cancel on Amazon', () => {
  it('the next reading brings it, with no call more than before; it stands in Needs you with the reason, and it cancels nothing', async () => {
    const before = await poll({ IsBuyerRequestedCancel: 'false' })
    expect([await why(before.id), (await needOf())?.kind]).toEqual([null, 'NO_PRODUCT'])
    amazon.calls.length = 0
    const after = await poll(PRESSED)
    expect(amazon.calls).toEqual(['getOrders', 'getOrderItems'])
    expect(await why(after.id)).toBe('The buyer pressed Cancel on Amazon')
    expect(await needOf()).toMatchObject({ kind: 'BUYER_CANCELS', chip: 'cancel', turn: 'YOU', title: expect.stringMatching(/ pressed Cancel on Amazon$/), short: '“Found cheaper somewhere else”. Not shipped. Does not count against us', verbs: [{ id: 'confirm_cancel' }, { id: 'write' }] })
    expect(after).toMatchObject({ id: before.id, status: before.status, cancelledAt: null, cancelOpen: null })
    expect(await inside(() => db().channelCancel.count())).toBe(0)
  })
  it('Amazon does not say it any more: it is gone here too, also when Amazon leaves the field out', async () => {
    for (const gone of [{ IsBuyerRequestedCancel: 'false' }, undefined]) {
      const { id } = await poll(PRESSED)
      expect(await why(id)).toBe('The buyer pressed Cancel on Amazon')
      await poll(gone)
      expect([await why(id), (await needOf())?.kind]).toEqual([null, 'NO_PRODUCT'])
    }
  })
  it('the order is cancelled, or Amazon ships it itself: nobody here has anything to do', async () => {
    await poll(PRESSED)
    await poll(PRESSED, { OrderStatus: 'Canceled' })
    expect(await needOf()).toBeNull()
    await database.db.exec('SET session_replication_role = replica; DELETE FROM "OrderItem"; DELETE FROM "Order"; SET session_replication_role = origin')
    await poll(PRESSED, { FulfillmentChannel: 'AFN' })
    expect(await needOf()).toBeNull()
  })
  it('another business reads none of it', async () => {
    const { id } = await poll(PRESSED)
    expect([await why(id, B), await needOf(NUMBER, B)]).toEqual([null, null])
  })
})

describe('🔴 a late order held until Release, with two businesses', () => {
  it('only its own business holds it, sees it and lets it go', async () => {
    const { id } = await poll(undefined, { LatestShipDate: at(-30) })
    expect((await inside(() => holdOrders({ orderIds: [id], reason: 'x' }, 'u-b'), B)).body).toMatchObject({ held: 0, skipped: [{ reason: 'NOT_FOUND' }] })
    expect((await inside(() => holdOrders({ orderIds: [id], reason: 'Wait for stock' }, 'u-a'))).body).toMatchObject({ held: 1 })
    expect(await needOf()).toMatchObject({ kind: 'ON_HOLD', title: 'On hold: Wait for stock' })
    expect(await needOf(NUMBER, B)).toBeNull()
    expect((await inside(() => releaseOrders({ orderIds: [id] }, 'u-b'), B)).body).toMatchObject({ released: 0, skipped: [{ reason: 'NOT_FOUND' }] })
    // Amazon sends the order again: the hold stays.
    await poll(undefined, { LatestShipDate: at(-30) })
    expect(await inside(() => db().order.findUniqueOrThrow({ where: { id } }))).toMatchObject({ shipSnoozeKind: 'UNTIL_RELEASED', shipSnoozeReason: 'Wait for stock', shipSnoozedBy: 'u-a' })
    expect((await inside(() => releaseOrders({ orderIds: [id] }, 'u-a'))).body).toMatchObject({ released: 1 })
  })
})
