/**
 * A Shopify shop of the second business: the messages a person made by hand (signed with the shop's own secret), and the orders of a
 * shop that was disconnected and connected again. Beside shopify-webhooks-two-shops.vitest.test.ts, which holds whose message it is.
 *
 * The real workspace hook, real signatures, row-level security. Shopify is never called; every name and number is made up.
 */
import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => (database.client as any)[p] }) }))
vi.mock('../lib/queue.js', async () => (await import('../test-support/returns-app.js')).noQueue(() => vi.fn(async () => undefined)))
vi.mock('../services/customer-cache.service.js', () => ({ linkAndRefreshCustomerForOrder: vi.fn(async () => undefined) }))
vi.mock('../services/order-events.service.js', () => ({ publishOrderEvent: vi.fn() }))
const signUp = vi.fn(async (accountId: string) => ({ accountId, live: true, perTopic: [] }))
vi.mock('../services/shopify/webhook-registration.service.js', async (original) => ({ ...(await original<object>()), ensureShopifyWebhookSubscriptions: signUp }))

process.env.NEXUS_CREDENTIAL_ENC_KEY = crypto.randomBytes(32).toString('base64')
const { withWorkspace } = await import('../lib/workspace-context.js')
const { orderReading } = await import('../services/shopify/order-reading.js')
const { startShopifyOrderImport } = await import('../services/shopify/order-import-start.service.js')
const { setMessageSecret } = await import('../services/shopify/message-secret.js')
const A = 'nexus_legacy_workspace', B = 'test_business_two', SHOP = 'second-test.myshopify.com', GID = 'gid://shopify/Shop/2'
const inside = <T>(workspaceId: string, work: () => Promise<T>): Promise<T> => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const DAY = 86_400_000
let app: FastifyInstance
let number = 8000

const connect = (id: string, { workspaceId = B, on = true, shop = SHOP, gid = GID, ...data }: Record<string, any> = {}) => inside(workspaceId, () => db().channelConnection.create({ data: {
  id, channelType: 'SHOPIFY', isActive: on, authStatus: on ? 'connected' : 'disconnected', externalAccountId: gid, region: shop, displayName: shop, identity: { userId: gid, username: shop, extra: { myshopifyDomain: shop } }, ...data,
} }))
const started = (connectionId: string, at: Date) => inside(B, () => db().shopifyOrderIngest.create({ data: { connectionId, activatedAt: at } }))
function send(topic: string, body: object, { secret = 'app-secret', shop = SHOP } = {}) {
  const payload = JSON.stringify(body)
  return app.inject({ method: 'POST', url: `/webhooks/shopify/${topic}`, payload, headers: { 'content-type': 'application/json', 'x-shopify-hmac-sha256': crypto.createHmac('sha256', secret).update(payload).digest('base64'), 'x-shopify-webhook-id': crypto.randomUUID(), 'x-shopify-shop-domain': shop } })
}
const order = (id: number, at = new Date()) => ({ id, created_at: at.toISOString(), updated_at: at.toISOString(), financial_status: 'paid', total_price: '50', currency: 'EUR', email: 'buyer-of-two@example.test', customer: { id: 5, first_name: 'Buyer', last_name: 'Two' }, line_items: [] })
const orders = (workspaceId: string) => inside(workspaceId, async () => (await db().order.findMany({ select: { channelOrderId: true } })).map((o: any) => o.channelOrderId))
const rows = (workspaceId: string, eventType: string) => inside(workspaceId, () => db().webhookEvent.findMany({ where: { eventType } })) as Promise<any[]>

beforeAll(async () => {
  Object.assign(process.env, { NEXUS_WORKSPACES_ENABLED: '1', NEXUS_ENABLE_SHOPIFY_ORDER_INGEST: '1', SHOPIFY_APP_CLIENT_ID: 'test-app', SHOPIFY_APP_CLIENT_SECRET: 'app-secret' })
  database = await formulaDatabase({ maxConnections: 4 })
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', 'Second business', 'active', 'test', '${B}', now())`)
  app = Fastify()
  app.addHook('preHandler', (await import('../lib/workspace-hook.js')).workspaceHook)
  await app.register((await import('./shopify-webhooks.js')).shopifyWebhookRoutes)
  await app.ready()
}, 120_000)
afterAll(async () => { for (const k of ['NEXUS_WORKSPACES_ENABLED', 'NEXUS_ENABLE_SHOPIFY_ORDER_INGEST', 'SHOPIFY_APP_CLIENT_ID', 'SHOPIFY_APP_CLIENT_SECRET', 'NEXUS_CREDENTIAL_ENC_KEY']) delete process.env[k]; await app?.close(); await database?.close() }, 60_000)
beforeEach(async () => {
  signUp.mockClear()
  await database.db.exec(`SET session_replication_role = replica; DELETE FROM "OrderItem"; DELETE FROM "Order"; DELETE FROM "WebhookEvent"; DELETE FROM "ConnectionEvent"; DELETE FROM "ShopifyOrderIngest"; DELETE FROM "ChannelAccountRoute"; DELETE FROM "ChannelAccountOwnership"; DELETE FROM "ChannelConnection"; SET session_replication_role = origin`)
})

describe('🔴 a message that a person made by hand in the shop, signed with the secret of that shop', () => {
  beforeEach(async () => {
    await connect('shop-b'); await started('shop-b', new Date(Date.now() - DAY))
    await connect('shop-a', { workspaceId: A, shop: 'first-test.myshopify.com', gid: 'gid://shopify/Shop/1' })
  })
  it('counts for that shop only, beside the secret of the app', async () => {
    expect((await send('orders/create', order(++number), { secret: 'secret-of-the-second-shop' })).statusCode).toBe(401)
    expect(await inside(B, () => setMessageSecret('shop-b', 'secret-of-the-second-shop'))).toBeNull()
    for (const secret of ['secret-of-the-second-shop', 'app-secret']) expect((await send('orders/create', order(++number), { secret })).statusCode).toBe(200)
    expect([await orders(B), await orders(A)]).toEqual([[String(number - 1), String(number)], []])
    // Whoever knows it can write nothing for another shop.
    expect((await send('orders/create', order(++number), { secret: 'secret-of-the-second-shop', shop: 'first-test.myshopify.com' })).statusCode).toBe(401)
    expect(await orders(A)).toEqual([])
    await inside(B, () => setMessageSecret('shop-b', null))
    expect((await send('orders/create', order(++number), { secret: 'secret-of-the-second-shop' })).statusCode).toBe(401)
  })
  it('is stored like the other keys, and only for a Shopify shop that is connected here', async () => {
    await inside(B, () => setMessageSecret('shop-b', 'secret-of-the-second-shop'))
    expect(JSON.stringify(await inside(B, () => db().channelConnection.findMany()))).not.toContain('secret-of-the-second-shop')
    expect(await inside(B, () => setMessageSecret('shop-b', 'short'))).toMatch(/too short/)
    expect(await inside(A, () => setMessageSecret('shop-b', 'secret-of-the-second-shop'))).toBe('This account is not connected here.')
  })
  it('a wrong signature is said in the business of the shop it claims, without a word of the message', async () => {
    await send('orders/create', order(++number), { secret: 'somebody-else' })
    expect(await rows(B, 'order/create')).toEqual([expect.objectContaining({ signatureOk: false, connectionId: 'shop-b', lastError: 'Wrong signature', payload: {}, rawBody: null })])
    expect(await orders(B)).toEqual([])
  })
})

describe('🔴 disconnected, and connected again: its orders wait for a person', () => {
  const oldStart = new Date('2026-10-01T08:00:00.000Z'), now = new Date()
  beforeEach(async () => {
    await connect('old', { on: false }); await started('old', oldStart)
    await inside(B, () => db().connectionEvent.create({ data: { connectionId: 'old', channelKey: 'SHOPIFY', type: 'disconnect', createdAt: new Date(now.getTime() - 3.5 * DAY) } }))
    await inside(B, () => db().order.create({ data: { channel: 'SHOPIFY', channelOrderId: '1', status: 'PROCESSING', totalPrice: 10, customerName: 'Test', customerEmail: 't@example.test', shippingAddress: {}, channelConnectionId: 'old' } }))
    await connect('new')
  })
  it('an order that comes is not taken in, and Channels says it once a day', async () => {
    for (let i = 0; i < 2; i++) expect((await send('orders/create', order(++number))).json()).toMatchObject({ success: true, ignored: 'not_started' })
    expect(await orders(B)).toEqual(['1'])
    const said = await rows(B, 'orders not read')
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({ connectionId: 'new', deliveries: 2, payload: {}, status: 'dlq' })
    expect(said[0].lastError).toMatch(/^Orders of second-test\.myshopify\.com are not read\. Nothing was taken in, and no stock was taken\. It came 2 times today, the last time at \d\d:\d\d\.$/)
  })
  it('the look says the shop, the old start date, how long it was away and the orders still open', async () => {
    expect(await inside(B, () => orderReading('new', now))).toEqual({ shop: SHOP, switchOn: true, since: null, openOrders: 1, earlier: { since: oldStart.toISOString(), awaySince: new Date(now.getTime() - 3.5 * DAY).toISOString(), awayDays: 4 } })
    expect(await inside(A, () => orderReading('new', now))).toBeNull()
  })
  it('from now on: an order placed before is left alone, the next one comes in', async () => {
    expect(await inside(B, () => startShopifyOrderImport('new', null))).toMatchObject({ newlyStarted: true })
    expect(signUp).toHaveBeenCalledWith('new')
    await send('orders/create', order(++number, new Date(Date.now() - DAY)))
    await send('orders/create', order(++number, new Date(Date.now() + 2_000)))
    expect(await orders(B)).toEqual(['1', String(number)])
    expect((await inside(B, () => orderReading('new', now)))?.earlier).toBeNull()
  })
  it('from the old day on: an order placed while the shop was away comes in', async () => {
    expect(await inside(B, () => startShopifyOrderImport('new', null, oldStart.toISOString()))).toMatchObject({ newlyStarted: true, since: oldStart.toISOString() })
    await send('orders/update', order(++number, new Date(Date.now() - DAY)))
    expect(await orders(B)).toEqual(['1', String(number)])
    // Pressed twice: the first date stays.
    expect(await inside(B, () => startShopifyOrderImport('new', null))).toMatchObject({ newlyStarted: false, since: oldStart.toISOString() })
  })
  it('another old date than the one that was shown is refused, and nothing is written down', async () => {
    await expect(inside(B, () => startShopifyOrderImport('new', null, '2026-11-01T08:00:00.000Z'))).rejects.toMatchObject({ code: 'EARLIER_START_CHANGED', statusCode: 409 })
    expect((await inside(B, () => orderReading('new', now)))?.since).toBeNull()
  })
  it('the same shop in another business is another shop: no old date is offered there', async () => {
    await database.db.exec(`SET session_replication_role = replica; UPDATE "ChannelConnection" SET "isActive" = false WHERE id = 'new'; SET session_replication_role = origin`)
    await database.db.exec(`SET session_replication_role = replica; INSERT INTO "ChannelConnection" (id, "workspaceId", "channelType", "externalAccountId", region, "isActive", "updatedAt") VALUES ('elsewhere', '${A}', 'SHOPIFY', '${GID}', '${SHOP}', true, now()); SET session_replication_role = origin`)
    expect(await inside(A, () => orderReading('elsewhere', now))).toMatchObject({ earlier: null, openOrders: 0 })
  })
})

describe('Channels › Messages of the account', () => {
  const view = async (now = new Date()) => (await import('../services/channel-desk/messages-in.js')).messagesIn({ id: 'shop-b', channel: 'SHOPIFY', isMain: true }, now)
  it('says when the last message came, what was not taken in, and the addresses; never a secret', async () => {
    process.env.NEXUS_PUBLIC_API_URL = 'https://api.example.test'
    await connect('shop-b')
    expect(await inside(B, () => view())).toMatchObject({ last: null, day: 0, notTaken: [], tells: true, shop: { name: SHOP, twice: false, ownSecret: false, orders: { since: null } } })
    await send('orders/create', order(++number)); await send('orders/create', order(++number), { secret: 'somebody-else' })
    await inside(B, () => setMessageSecret('shop-b', 'secret-of-the-second-shop'))
    const now = await inside(B, () => view())
    expect(now).toMatchObject({ last: { at: expect.any(String), what: expect.any(String) }, day: 1, shop: { ownSecret: true } })
    expect(now.notTaken.map((one) => one.words).sort()).toEqual([expect.stringMatching(/^A message with a wrong signature\. Nothing was taken in\.$/), expect.stringMatching(/^Orders of second-test\.myshopify\.com are not read/)])
    expect(now.shop!.addresses[0]).toEqual({ what: 'Order creation', address: 'https://api.example.test/webhooks/shopify/orders/create' })
    expect(JSON.stringify(now)).not.toContain('secret-of-the-second-shop')
    delete process.env.NEXUS_PUBLIC_API_URL
  })
  it('🔴 one shop connected in two businesses: refused, nothing written, and both see it', async () => {
    await connect('shop-b'); await started('shop-b', new Date(Date.now() - DAY))
    // The database refuses a second connection of one shop id, so this is one whose id was never kept.
    await connect('shop-a', { workspaceId: A, gid: null, identity: {} })
    await inside(A, () => db().channelConnection.updateMany({ data: { identity: { extra: { myshopifyDomain: SHOP } } } }))
    expect((await send('orders/create', order(++number))).statusCode).toBe(503)
    expect([await orders(A), await orders(B)]).toEqual([[], []])
    expect((await inside(B, () => view())).shop).toMatchObject({ name: SHOP, twice: true })
    expect((await inside(A, async () => (await import('../services/channel-desk/messages-in.js')).messagesIn({ id: 'shop-a', channel: 'SHOPIFY', isMain: true }))).shop).toMatchObject({ twice: true })
  })
  it('another business sees nothing of it', async () => {
    await connect('shop-b'); await send('orders/create', order(++number))
    expect(await inside(A, () => view())).toMatchObject({ last: null, day: 0, notTaken: [], shop: null })
  })
})
