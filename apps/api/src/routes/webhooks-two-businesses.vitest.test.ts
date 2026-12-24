/**
 * Messages from outside find their business: two businesses, each with a Shopify shop and a Sendcloud of its own, the real
 * workspace hook, real signatures and row-level security. No channel and no carrier is called.
 */
import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => (database.client as any)[p] }) }))
vi.mock('../lib/queue.js', async () => (await import('../test-support/returns-app.js')).noQueue(() => vi.fn(async () => undefined)))
vi.mock('../services/customer-cache.service.js', () => ({ linkAndRefreshCustomerForOrder: vi.fn(async () => undefined) }))
vi.mock('../services/shopify/marketing-consent.service.js', () => ({
  handleEmailConsentWebhook: vi.fn(), redactShopifyMarketingConsent: vi.fn(async () => 0), captureBuyerConsentQuietly: vi.fn(async () => undefined), purgeShopifyMarketingConsent: vi.fn(async () => 0),
}))

const A = 'nexus_legacy_workspace', B = 'test_business_two'
const SHOP = { [A]: 'first-test.myshopify.com', [B]: 'second-test.myshopify.com' }
const APP_SECRET = 'test-app-secret'
const { withWorkspace } = await import('../lib/workspace-context.js')
const inside = <T>(workspaceId: string, work: () => Promise<T>): Promise<T> => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client
let app: FastifyInstance

async function connect(workspaceId: string, data: Record<string, unknown> = {}) {
  const id = `shop-${workspaceId}`
  await inside(workspaceId, () => db().channelConnection.create({ data: {
    id, channelType: 'SHOPIFY', externalAccountId: `gid://shopify/Shop/${workspaceId.length}`, displayName: SHOP[workspaceId], region: SHOP[workspaceId], isActive: true, authStatus: 'connected',
    identity: { extra: { myshopifyDomain: SHOP[workspaceId] } }, ...data,
  } as never }))
  await inside(workspaceId, () => db().shopifyOrderIngest.create({ data: { connectionId: id, activatedAt: new Date('2026-01-01T00:00:00Z') } as never }))
}
const shopify = (path: string, body: object, headers: Record<string, string> = {}, secret = APP_SECRET) => {
  const payload = JSON.stringify(body)
  return app.inject({ method: 'POST', url: `/webhooks/shopify/${path}`, payload, headers: { 'content-type': 'application/json', 'x-shopify-hmac-sha256': crypto.createHmac('sha256', secret).update(payload).digest('base64'), 'x-shopify-webhook-id': crypto.randomUUID(), ...headers } })
}
const order = (id: number, buyer = 'Buyer of the second shop') => ({ id, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', financial_status: 'paid', total_price: '50', currency: 'EUR', email: 'buyer@example.test', customer: { id: 1, first_name: buyer, last_name: '' }, line_items: [] })
const orders = (workspaceId: string) => inside(workspaceId, async () => (await db().order.findMany({ where: { channel: 'SHOPIFY' }, select: { channelOrderId: true, customerName: true } })))

beforeAll(async () => {
  process.env.NEXUS_WORKSPACES_ENABLED = '1'; process.env.NEXUS_ENABLE_SHOPIFY_ORDER_INGEST = '1'
  process.env.SHOPIFY_APP_CLIENT_ID = 'test-app'; process.env.SHOPIFY_APP_CLIENT_SECRET = APP_SECRET
  database = await formulaDatabase({ maxConnections: 4 })
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', 'Second business', 'active', 'test', '${B}', now())`)
  app = Fastify()
  const { workspaceHook } = await import('../lib/workspace-hook.js')
  app.addHook('preHandler', workspaceHook)
  await app.register((await import('./shopify-webhooks.js')).shopifyWebhookRoutes)
  await app.register((await import('./sendcloud-webhooks.routes.js')).sendcloudWebhookRoutes)
  await app.ready()
}, 120_000)
afterAll(async () => { for (const k of ['NEXUS_WORKSPACES_ENABLED', 'NEXUS_ENABLE_SHOPIFY_ORDER_INGEST', 'SHOPIFY_APP_CLIENT_ID', 'SHOPIFY_APP_CLIENT_SECRET', 'NEXUS_SENDCLOUD_WEBHOOK_SECRET']) delete process.env[k]; await app?.close(); await database?.close() }, 60_000)

describe('PROOF of today', () => {
  it('Shopify, both shops connected: each order goes to its own business', async () => {
    await connect(A); await connect(B)
    const r = await shopify('orders/create', order(1001), { 'x-shopify-shop-domain': SHOP[B] })
    console.log('both connected', r.statusCode, r.body, 'A', await orders(A), 'B', await orders(B))
  })
  it('Shopify, the second shop is switched off', async () => {
    await inside(B, () => db().channelConnection.update({ where: { id: `shop-${B}` }, data: { isActive: false } }))
    const r = await shopify('orders/create', order(1002), { 'x-shopify-shop-domain': SHOP[B] })
    console.log('B off: order', r.statusCode, r.body, 'A', await orders(A), 'B', await orders(B))
    const gone = await shopify('app/uninstalled', { id: 2, myshopify_domain: SHOP[B] }, { 'x-shopify-shop-domain': SHOP[B] })
    console.log('B off: uninstalled', gone.statusCode, gone.body, 'A connection', await inside(A, () => db().channelConnection.findMany({ select: { id: true, isActive: true, authStatus: true } })))
  })
  it('Shopify, a wrong signature: what stands in whose ledger', async () => {
    const r = await shopify('orders/create', order(1003), { 'x-shopify-shop-domain': SHOP[B] }, 'another-app-secret')
    const rows = await inside(A, () => db().webhookEvent.findMany({ where: { signatureOk: false }, select: { payload: true, lastError: true } }))
    console.log('wrong secret', r.statusCode, 'A ledger', JSON.stringify(rows).slice(0, 400))
  })
  it('Sendcloud', async () => {
    process.env.NEXUS_SENDCLOUD_WEBHOOK_SECRET = 'first-secret'
    await inside(B, () => db().carrier.create({ data: { code: 'SENDCLOUD', name: 'Sendcloud', isActive: true, webhookSecret: 'second-secret' } as never }))
    await inside(B, () => db().shipment.create({ data: { id: 'ship-b', status: 'LABEL_PRINTED', carrierCode: 'SENDCLOUD', sendcloudParcelId: '555', trackingNumber: 'TRACK555' } as never }))
    const send = (secret: string) => { const payload = JSON.stringify({ action: 'parcel_status_changed', timestamp: Date.now() / 1000, parcel: { id: 555, status: { id: 4 } } }); return app.inject({ method: 'POST', url: '/api/webhooks/sendcloud', payload, headers: { 'content-type': 'application/json', 'sendcloud-signature': crypto.createHmac('sha256', secret).update(payload).digest('hex') } }) }
    for (const secret of ['second-secret', 'first-secret']) { const r = await send(secret); console.log('sendcloud', secret, r.statusCode, r.body, await inside(B, () => db().shipment.findUnique({ where: { id: 'ship-b' }, select: { status: true } }))) }
  })
})
