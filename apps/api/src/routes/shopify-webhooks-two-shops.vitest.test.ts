/**
 * Two businesses, each with a Shopify shop, and one app secret for both. A message belongs to the business whose stored shop is the
 * one it names, and to no other: not to "the only connected shop" (24 December 2026: an order of a shop that was switched off in
 * Nexus was written into the other business, and "app uninstalled" from that shop cut the other business off from Shopify).
 *
 * A shop can also get another myshopify name. Then its messages name a shop nobody knows, until the check of the sign-in
 * (every 15 minutes) has learned it: until then Shopify is asked to send them again (503), so no order is lost.
 *
 * The real workspace hook, real signatures, row-level security. No channel is called; every name and number is made up.
 */
import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const lines: Array<{ level: string; message: string; context: any }> = []
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => (database.client as any)[p] }) }))
// No queue and no Redis: whatever a writer wants to put in one is dropped.
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(), addBulk: vi.fn(), getJob: vi.fn(), getJobCounts: vi.fn() }
  return {
    addJobSafely: async () => ({ enqueued: false, skipped: true }), redis: { connection: null }, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    getQueueStats: async () => ({}), initializeQueue: async () => true, closeQueue: async () => {}, getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
  }
})
vi.mock('../utils/logger.js', () => { const at = (level: string) => (message: string, context?: unknown) => { lines.push({ level, message, context }) }; return { logger: { info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug') } } })
vi.mock('../services/customer-cache.service.js', () => ({ linkAndRefreshCustomerForOrder: vi.fn(async () => undefined) }))
vi.mock('../services/order-events.service.js', () => ({ publishOrderEvent: vi.fn() }))
vi.mock('../services/monitoring/alert.service.js', () => ({ alertService: { createAlert: vi.fn(async () => ({})) }, AlertType: { CONNECTION_HEALTH: 'CONNECTION_HEALTH' } }))

const A = 'nexus_legacy_workspace', B = 'test_business_two'
const SHOP: Record<string, string> = { [A]: 'first-test.myshopify.com', [B]: 'second-test.myshopify.com' }
const SECRET = 'test-app-secret'
process.env.NEXUS_CREDENTIAL_ENC_KEY = crypto.randomBytes(32).toString('base64')
const { withWorkspace } = await import('../lib/workspace-context.js')
const { encryptCredentials } = await import('../lib/crypto.js')
const inside = <T>(workspaceId: string, work: () => Promise<T>): Promise<T> => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
/** What Shopify answers to the check of the sign-in: which shop it is, under which name; `moved` = the old address leads to the new one. */
const shopify = vi.fn(async (_url: string, _init?: RequestInit) => new Response('{}', { status: 500 }))
vi.stubGlobal('fetch', (url: unknown, init?: RequestInit) => shopify(String(url), init))
let app: FastifyInstance
let number = 7000

/** The connection of a business as the sign-in leaves it; `named: false` = one that was saved before the shop's name was kept. */
async function connect(workspaceId: string, { on = true, named = true, ...data }: { on?: boolean; named?: boolean } & Record<string, unknown> = {}) {
  const id = `shop-${workspaceId}`, shop = SHOP[workspaceId]
  const { blob } = await encryptCredentials({ accessToken: 'test-token', refreshToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null })
  await inside(workspaceId, async () => {
    await db().channelConnection.create({ data: {
      id, channelType: 'SHOPIFY', credentialsEnc: blob, managedBy: 'oauth', isActive: on, authStatus: on ? 'connected' : 'disconnected', externalAccountId: named ? `gid://shopify/Shop/${shop.length}` : null,
      ...(named ? { region: shop, displayName: 'A test shop', identity: { userId: `gid://shopify/Shop/${shop.length}`, username: shop, extra: { myshopifyDomain: shop } } } : { displayName: 'Shopify' }), ...data,
    } })
    await db().shopifyOrderIngest.create({ data: { connectionId: id, activatedAt: new Date('2026-01-01T00:00:00Z') } })
  })
}
function send(topic: string, body: object, { shop, secret = SECRET, delivery = crypto.randomUUID() }: { shop?: string; secret?: string; delivery?: string } = {}) {
  const payload = JSON.stringify(body)
  return app.inject({ method: 'POST', url: `/webhooks/shopify/${topic}`, payload, headers: { 'content-type': 'application/json', 'x-shopify-hmac-sha256': crypto.createHmac('sha256', secret).update(payload).digest('base64'), 'x-shopify-webhook-id': delivery, ...(shop ? { 'x-shopify-shop-domain': shop } : {}) } })
}
const order = (id: number) => ({ id, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', financial_status: 'paid', fulfillment_status: null, total_price: '50', currency: 'EUR', email: 'buyer-of-two@example.test', customer: { id: 5, first_name: 'Buyer', last_name: 'Two' }, line_items: [{ id: id * 10, sku: 'TEST-SKU', title: 'Test jacket', quantity: 1, price: '50' }] })
const refund = (id: number, orderId: number) => ({ id, order_id: orderId, created_at: '2026-12-02T10:00:00Z', note: 'too small', refund_line_items: [{ quantity: 1, subtotal: '50', line_item: { id: orderId * 10, sku: 'TEST-SKU' } }] })
const fulfilment = (id: number, orderId: number) => ({ id, order_id: orderId, status: 'success', created_at: '2026-12-02T10:00:00Z', line_items: [{ id: orderId * 10, quantity: 1 }] })
const stock = { inventory_item_id: 4410, location_id: 8810, available: 3, updated_at: '2026-12-02T10:00:00Z' }
const uninstalled = (shop: string) => ({ id: 9, myshopify_domain: shop })

/** Everything a message can leave behind in a business. */
const found = (workspaceId: string) => inside(workspaceId, async () => ({
  orders: (await db().order.findMany({ where: { channel: 'SHOPIFY' }, select: { channelOrderId: true, status: true }, orderBy: { channelOrderId: 'asc' } })).map((o: any) => `${o.channelOrderId} ${o.status}`),
  returns: await db().return.count(), stock: await db().channelStockEvent.count(), messages: await db().webhookEvent.count({ where: { eventType: { not: 'another shop' } } }),
  shops: (await db().channelConnection.findMany({ where: { channelType: 'SHOPIFY' }, select: { isActive: true, authStatus: true } })).map((c: any) => `${c.isActive ? 'on' : 'off'} ${c.authStatus}`),
}))

/** The line in Channels about messages that were not taken in. */
const said = (workspaceId: string) => inside(workspaceId, () => db().webhookEvent.findMany({ where: { eventType: 'another shop' }, select: { lastError: true, deliveries: true, payload: true, rawBody: true, status: true, verificationHeaders: true, createdAt: true } })) as Promise<any[]>

beforeAll(async () => {
  process.env.NEXUS_WORKSPACES_ENABLED = '1'; process.env.NEXUS_ENABLE_SHOPIFY_ORDER_INGEST = '1'
  process.env.SHOPIFY_APP_CLIENT_ID = 'test-app'; process.env.SHOPIFY_APP_CLIENT_SECRET = SECRET
  database = await formulaDatabase({ maxConnections: 4 })
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', 'Second business', 'active', 'test', '${B}', now())`)
  // The same location and item number in both businesses: what a stock message would find if it came to the wrong one.
  for (const id of [A, B]) await inside(id, () => db().stockLocation.create({ data: { code: `SHOP-${id}`, name: 'Shop', type: 'SHOPIFY_LOCATION', externalChannel: 'SHOPIFY', externalLocationId: '8810' } }))
  app = Fastify()
  app.addHook('preHandler', (await import('../lib/workspace-hook.js')).workspaceHook)
  await app.register((await import('./shopify-webhooks.js')).shopifyWebhookRoutes)
  await app.ready()
}, 120_000)
afterAll(async () => { for (const k of ['NEXUS_WORKSPACES_ENABLED', 'NEXUS_ENABLE_SHOPIFY_ORDER_INGEST', 'SHOPIFY_APP_CLIENT_ID', 'SHOPIFY_APP_CLIENT_SECRET', 'NEXUS_CREDENTIAL_ENC_KEY']) delete process.env[k]; vi.unstubAllGlobals(); await app?.close(); await database?.close() }, 60_000)
beforeEach(async () => {
  // Shipments, returns and messages of the test before; the ledger refuses a DELETE, so its rows go with the trigger off.
  await database.db.exec(`SET session_replication_role = replica; DELETE FROM "ReturnItem"; DELETE FROM "Return"; DELETE FROM "ChannelStockEvent"; DELETE FROM "OrderItem"; DELETE FROM "Order"; DELETE FROM "WebhookEvent"; DELETE FROM "ConnectionScope"; DELETE FROM "ConnectionEvent"; DELETE FROM "Notification"; DELETE FROM "ShopifyOrderIngest"; DELETE FROM "ChannelAccountRoute"; DELETE FROM "ChannelAccountOwnership"; DELETE FROM "ChannelConnection"; SET session_replication_role = origin`)
  lines.length = 0
})

describe('🔴 only one shop is connected, and the message names another one', () => {
  const NOTHING = { orders: [], returns: 0, stock: 0, messages: 0, shops: ['on connected'] }
  beforeEach(async () => { await connect(A); await connect(B, { on: false }) })

  it('an order is not written into the other business; Shopify is asked again, and one line in the log names both shops', async () => {
    const answer = await send('orders/create', order(++number), { shop: SHOP[B] })
    expect(await found(A)).toEqual(NOTHING)
    expect(await found(B)).toMatchObject({ orders: [], messages: 0 })
    // 503: it may be a shop with a new name. Shopify sends it again for some hours, and then it stops.
    expect(answer.statusCode).toBe(503)
    const warned = lines.filter((l) => l.level === 'warn' && /refused/.test(l.message))
    expect(warned).toHaveLength(1)
    expect(warned[0].context).toMatchObject({ shopDomain: SHOP[B], connected: [SHOP[A]] })
    expect(JSON.stringify(lines)).not.toContain('buyer-of-two')
  })
  it('🔴 it is not silent: Channels of the business that has this shop says so, with how many, and without a word of a buyer', async () => {
    for (let i = 0; i < 3; i++) await send('orders/create', order(++number), { shop: SHOP[B] })
    expect(await said(A)).toEqual([])
    const [line, ...more] = await said(B)
    expect(more).toEqual([])
    expect(line).toMatchObject({ deliveries: 3, status: 'dlq', payload: { shop: SHOP[B] }, rawBody: null })
    expect(line.lastError).toMatch(/^Messages came of a shop that is switched off here: second-test\.myshopify\.com\. Nothing was taken in\. It came 3 times today, the last time at \d\d:\d\d\.$/)
    expect(JSON.stringify(line)).not.toMatch(/buyer|Two|TEST-SKU/)
  })
  it.each([
    ['orders/update', (same: number) => ({ ...order(same), financial_status: 'refunded' })],
    ['refunds/create', (same: number) => refund(1, same)],
    ['fulfillments/create', (same: number) => fulfilment(2, same)],
    ['inventory/update', () => stock],
  ])('%s touches nothing of the other business, not even an order with the same number', async (topic, body) => {
    const same = ++number
    await send('orders/create', order(same), { shop: SHOP[A] })
    const before = await found(A)
    expect(before).toMatchObject({ orders: [`${same} PROCESSING`], messages: 1 })
    const answer = await send(topic, body(same), { shop: SHOP[B] })
    expect(await found(A)).toEqual(before)
    expect(answer.statusCode).toBe(503)
  })
  it('“app uninstalled” cuts off nobody but the shop that said it', async () => {
    expect((await send('app/uninstalled', uninstalled(SHOP[B]), { shop: SHOP[B] })).statusCode).toBe(200)
    expect(await found(A)).toEqual(NOTHING)
    // It is noted where it belongs, also after the shop was switched off.
    expect(await found(B)).toMatchObject({ messages: 1, shops: ['off disconnected'] })
  })
  it('a request to delete a buyer’s data goes to the business of that shop, not to the other one', async () => {
    const answer = await send('customers/redact', { shop_domain: SHOP[B], customer: { id: 5, email: 'buyer-of-two@example.test' } }, { shop: SHOP[B] })
    expect(answer.statusCode).toBe(200)
    expect([(await found(A)).messages, (await found(B)).messages]).toEqual([0, 1])
  })
  it('a shop that nobody ever had: its orders are asked for again, its “uninstalled” and privacy requests are answered; the only connected business is told', async () => {
    const answers: number[] = []
    for (const topic of ['orders/create', 'products/update', 'app/uninstalled', 'shop/redact']) answers.push((await send(topic, { ...order(++number), myshopify_domain: 'stranger-test.myshopify.com' }, { shop: 'stranger-test.myshopify.com' })).statusCode)
    expect(answers).toEqual([503, 503, 200, 200])
    expect(await found(A)).toEqual(NOTHING)
    expect([(await found(B)).messages, (await said(B)).length]).toEqual([0, 0])
    expect((await said(A)).map((l) => l.lastError)).toEqual([expect.stringMatching(/^Messages of another shop came: stranger-test\.myshopify\.com\. Nothing was taken in\. It came 2 times today/)])
  })
  it('a message that names no shop is nobody’s', async () => {
    await send('orders/create', order(++number))
    expect(await found(A)).toEqual(NOTHING)
  })
})

describe('🔴 a shop gets another myshopify name', () => {
  const NEW = 'first-test-new.myshopify.com', ID = `gid://shopify/Shop/${SHOP[A].length}`
  const check = () => inside(A, async () => (await import('../jobs/cx-heartbeat.job.js')).runHeartbeatFor(await db().channelConnection.findUniqueOrThrow({ where: { id: `shop-${A}` } })))
  const answers = (id: string, name: string) => new Response(JSON.stringify({ data: { shop: { id, name: 'A test shop', myshopifyDomain: name, primaryDomain: { host: 'shop.example.test' } }, currentAppInstallation: { accessScopes: [{ handle: 'read_orders' }] } } }))
  const names = () => inside(A, async () => (await db().channelAccountRoute.findUnique({ where: { connectionId: `shop-${A}` } })).inboundAliases as string[])
  beforeEach(async () => { await connect(A); shopify.mockReset() })

  it.each([
    ['the old address still answers', async () => answers(ID, NEW)],
    ['the old address leads to the new one', async (url: string) => (url.startsWith(`https://${SHOP[A]}/`) ? new Response(null, { status: 301, headers: { location: url.replace(SHOP[A], NEW) } }) : answers(ID, NEW))],
  ])('%s: the first message is asked for again, the check learns the name, and the order is taken once', async (_how, answer) => {
    const delivery = crypto.randomUUID(), body = order(++number)
    expect((await send('orders/create', body, { shop: NEW, delivery })).statusCode).toBe(503)
    expect((await found(A)).orders).toEqual([])
    expect(await said(A)).toHaveLength(1)

    shopify.mockImplementation(answer)
    expect(await check()).toMatchObject({ ok: true, authStatus: 'connected' })
    expect(await names()).toContain(NEW)

    for (let i = 0; i < 2; i++) expect((await send('orders/create', body, { shop: NEW, delivery })).statusCode).toBe(200)
    expect(await found(A)).toMatchObject({ orders: [`${number} PROCESSING`], messages: 1 })
    // The old name stays a name of it, and the calls of Nexus go to the new one.
    expect((await send('orders/create', order(++number), { shop: SHOP[A] })).statusCode).toBe(200)
    expect((await found(A)).orders).toHaveLength(2)
    expect(await inside(A, () => db().channelConnection.findFirst({ select: { region: true, externalAccountId: true } }))).toEqual({ region: NEW, externalAccountId: ID })
    expect(await check()).toMatchObject({ ok: true })
    // Its "app uninstalled" is known by the new name, too.
    await send('app/uninstalled', uninstalled(NEW), { shop: NEW })
    expect((await found(A)).shops).toEqual(['off revoked'])
  })
  it('another shop under that name is never taken', async () => {
    shopify.mockImplementation(async () => answers('gid://shopify/Shop/999999', NEW))
    expect(await check()).toMatchObject({ ok: false })
    expect(await names()).toEqual([SHOP[A]])
    expect((await send('orders/create', order(++number), { shop: NEW })).statusCode).toBe(503)
    expect((await found(A)).orders).toEqual([])
  })
  it('the sign-in goes nowhere but to Shopify: an address outside it is not followed', async () => {
    shopify.mockImplementation(async () => new Response(null, { status: 301, headers: { location: 'https://first-test.myshopify.com.elsewhere.example/admin' } }))
    expect(await check()).toMatchObject({ ok: false })
    expect(shopify.mock.calls.map(([url]) => new URL(url).hostname)).toEqual([SHOP[A]])
  })
})

describe('what works today goes on working', () => {
  it('both shops connected: each order goes to its own business, also with the same number', async () => {
    await connect(A); await connect(B)
    const same = ++number
    for (const id of [B, A]) expect((await send('orders/create', order(same), { shop: SHOP[id] })).statusCode).toBe(200)
    expect([(await found(A)).orders, (await found(B)).orders]).toEqual([[`${same} PROCESSING`], [`${same} PROCESSING`]])
    await send('refunds/create', refund(3, same), { shop: SHOP[B] })
    expect([(await found(A)).returns, (await found(B)).returns]).toEqual([0, 1])
  })
  it('the only shop, and its name was never kept: its messages still come in', async () => {
    await connect(A, { named: false })
    expect((await send('orders/create', order(++number), { shop: SHOP[A] })).statusCode).toBe(200)
    expect((await found(A)).orders).toEqual([`${number} PROCESSING`])
  })
  it('the name on the page, which a person can type, brings no message in; it can only keep one out', async () => {
    await connect(A, { named: false, displayName: SHOP[B] }); await connect(B, { on: false })
    await send('app/uninstalled', uninstalled(SHOP[B]), { shop: SHOP[B] })
    expect((await found(A)).shops).toEqual(['on degraded'])
    await inside(A, () => db().channelConnection.updateMany({ data: { displayName: SHOP[A] } }))
    expect((await send('orders/create', order(++number), { shop: SHOP[B] })).statusCode).toBe(503)
    expect((await found(A)).orders).toEqual([])
  })
  it('🔴 but “app uninstalled” does not cut an unnamed shop off: Channels asks a person to check the sign-in', async () => {
    await connect(A, { named: false })
    expect((await send('app/uninstalled', uninstalled(SHOP[B]), { shop: SHOP[B] })).statusCode).toBe(200)
    // Still on: writes go on. "degraded" is what Channels shows with the words, until the next check of the sign-in.
    expect((await found(A)).shops).toEqual(['on degraded'])
    const row = await inside(A, () => db().channelConnection.findFirst({ select: { lastError: true, lastErrorAt: true } })) as any
    expect(row.lastError).toMatch(/Check the sign-in/)
    expect(row.lastErrorAt).toBeInstanceOf(Date)
  })
  it('a shop whose name stands only in the address its calls go to is found by it, also beside a second shop', async () => {
    await connect(A, { identity: {}, externalAccountId: null }); await connect(B)
    expect((await send('orders/create', order(++number), { shop: SHOP[A] })).statusCode).toBe(200)
    expect([(await found(A)).orders, (await found(B)).orders]).toEqual([[`${number} PROCESSING`], []])
  })
  it('“app uninstalled” of a connected shop still switches that shop off, and only that one', async () => {
    await connect(A); await connect(B)
    expect((await send('app/uninstalled', uninstalled(SHOP[B]), { shop: SHOP[B] })).statusCode).toBe(200)
    expect([(await found(A)).shops, (await found(B)).shops]).toEqual([['on connected'], ['off revoked']])
  })
  it('a message sent twice counts once', async () => {
    await connect(A)
    const delivery = crypto.randomUUID()
    const body = order(++number)
    for (let i = 0; i < 2; i++) expect((await send('orders/create', body, { shop: SHOP[A], delivery })).statusCode).toBe(200)
    expect(await found(A)).toMatchObject({ orders: [`${number} PROCESSING`], messages: 1 })
  })
})

describe('a wrong signature', () => {
  it('🔴 leaves the time, the topic and the shop it claims, and not one word of the message', async () => {
    await connect(A); await connect(B)
    expect((await send('orders/create', order(++number), { shop: SHOP[B], secret: 'another-secret' })).statusCode).toBe(401)
    const rows = await inside(A, () => db().webhookEvent.findMany({})) as any[]
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ channel: 'SHOPIFY', eventType: 'order/create', signatureOk: false, status: 'failed', payload: {}, rawBody: null, connectionId: null, lastError: `Wrong signature (claimed shop ${SHOP[B]})` })
    expect(JSON.stringify(rows)).not.toContain('buyer-of-two')
    expect([(await found(A)).orders, (await found(B)).orders]).toEqual([[], []])
  })
})
