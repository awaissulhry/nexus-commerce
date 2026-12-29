/**
 * Sendcloud's messages find their business. Two businesses, each with its own Sendcloud keys, all sending to one address: the
 * signature says whose message it is. The real workspace hook, real signatures, row-level security; no carrier is called, and
 * every name and number is made up. Also here: the buyer's parcel page of a number that names no business.
 */
import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const lines: string[] = []
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => (database.client as any)[p] }) }))
const mails = vi.hoisted(() => [] as Array<[string, { to: string }]>)
vi.mock('../services/email/index.js', async (original) => ({ ...(await original<object>()), sendShipmentEmail: async (kind: string, mail: { to: string }) => { mails.push([kind, mail]); return { ok: true, provider: 'mock', dryRun: true } } }))
vi.mock('../lib/queue.js', async () => (await import('../test-support/returns-app.js')).noQueue(() => vi.fn(async () => undefined)))
vi.mock('../utils/logger.js', () => { const at = (level: string) => (message: string, context?: unknown) => { lines.push(`${level} ${message} ${JSON.stringify(context ?? {})}`) }; return { logger: { info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug') } } })

process.env.NEXUS_CREDENTIAL_ENC_KEY = crypto.randomBytes(32).toString('base64')
const { encryptSecret } = await import('../lib/crypto.js')
const { withWorkspace } = await import('../lib/workspace-context.js')
const A = 'nexus_legacy_workspace', B = 'test_business_two', C = 'test_business_three'
const inside = <T>(workspaceId: string, work: () => Promise<T>): Promise<T> => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
let app: FastifyInstance

const keys = (privateKey: string) => encryptSecret(JSON.stringify({ publicKey: 'test-public', privateKey, integrationId: 1 }))
const carrier = (workspaceId: string, data: Record<string, unknown> = {}) => inside(workspaceId, () => db().carrier.create({ data: { code: 'SENDCLOUD', name: 'Sendcloud', isActive: true, ...data } }))
/** The same parcel number, tracking number and SKU in each business that asks for it. */
const parcel = (workspaceId: string, { tracking = 'TEST-TRACK-555', id = '555' } = {}) => inside(workspaceId, () => db().shipment.create({ data: { id: `ship-${workspaceId}`, status: 'LABEL_PRINTED', carrierCode: 'SENDCLOUD', sendcloudParcelId: id, trackingNumber: tracking, items: { create: [{ sku: 'TEST-SKU', quantity: 1 }] } } }))
const message = (over: Record<string, unknown> = {}) => ({ action: 'parcel_status_changed', timestamp: 1_798_000_000, parcel: { id: 555, name: 'Buyer Two', address: 'Teststreet 1', email: 'buyer-of-two@example.test', status: { id: 4, message: 'On the way' }, tracking_number: 'TEST-TRACK-555' }, ...over })
function send(secret: string, body: object = message()) {
  const payload = JSON.stringify(body)
  return app.inject({ method: 'POST', url: '/api/webhooks/sendcloud', payload, headers: { 'content-type': 'application/json', 'sendcloud-signature': crypto.createHmac('sha256', secret).update(payload).digest('hex') } })
}
const found = (workspaceId: string) => inside(workspaceId, async () => ({
  parcels: (await db().shipment.findMany({ select: { status: true } })).map((s: any) => s.status), scans: await db().trackingEvent.count(), messages: await db().webhookEvent.count({ where: { eventType: 'parcel_status_changed' } }),
}))

beforeAll(async () => {
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
  database = await formulaDatabase({ maxConnections: 4 })
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', 'Second business', 'active', 'test', '${B}', now()), ('${C}', 'Third business', 'archived', 'test', '${C}', now())`)
  app = Fastify()
  app.addHook('preHandler', (await import('../lib/workspace-hook.js')).workspaceHook)
  await app.register((await import('./sendcloud-webhooks.routes.js')).sendcloudWebhookRoutes)
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 120_000)
afterAll(async () => { for (const k of ['NEXUS_WORKSPACES_ENABLED', 'NEXUS_CREDENTIAL_ENC_KEY', 'NEXUS_SENDCLOUD_WEBHOOK_SECRET']) delete process.env[k]; await app?.close(); await database?.close() }, 60_000)
beforeEach(async () => {
  delete process.env.NEXUS_SENDCLOUD_WEBHOOK_SECRET; lines.length = 0
  await database.db.exec(`SET session_replication_role = replica; DELETE FROM "TrackingEvent"; DELETE FROM "ShipmentItem"; DELETE FROM "Return"; DELETE FROM "Shipment"; DELETE FROM "WebhookEvent"; DELETE FROM "CarrierAccount"; DELETE FROM "Carrier"; SET session_replication_role = origin`)
})

describe('🔴 a message goes to the business whose Sendcloud signed it', () => {
  it('two businesses with the same parcel number: each hears only its own', async () => {
    await carrier(A, { webhookSecret: encryptSecret('first-secret') }); await carrier(B, { webhookSecret: encryptSecret('second-secret') })
    await parcel(A); await parcel(B)
    expect((await send('second-secret')).statusCode).toBe(200)
    expect([await found(A), await found(B)]).toEqual([{ parcels: ['LABEL_PRINTED'], scans: 0, messages: 0 }, { parcels: ['IN_TRANSIT'], scans: 1, messages: 1 }])
    expect((await send('first-secret')).statusCode).toBe(200)
    expect([await found(A), await found(B)]).toEqual([{ parcels: ['IN_TRANSIT'], scans: 1, messages: 1 }, { parcels: ['IN_TRANSIT'], scans: 1, messages: 1 }])
  })
  it('the secret of the server stays the first business’s, and only its', async () => {
    process.env.NEXUS_SENDCLOUD_WEBHOOK_SECRET = 'server-secret'
    await carrier(A); await carrier(B); await parcel(A); await parcel(B)
    expect((await send('server-secret')).statusCode).toBe(200)
    expect([(await found(A)).parcels, (await found(B)).parcels]).toEqual([['IN_TRANSIT'], ['LABEL_PRINTED']])
    // Once the first business has made its own, the one of the server is a stranger's.
    await inside(A, () => db().carrier.updateMany({ data: { webhookSecret: encryptSecret('own-secret') } }))
    expect((await send('server-secret', message({ timestamp: 1_798_000_100 }))).statusCode).toBe(401)
  })
  it('the secret key of the Sendcloud keys counts as well, also of a second Sendcloud account', async () => {
    const { id: carrierId } = await carrier(B, { credentialsEncrypted: keys('second-key') })
    await inside(B, () => db().carrierAccount.create({ data: { carrierId, accountLabel: 'Warehouse two', credentialsEncrypted: keys('third-key') } }))
    await parcel(B)
    expect((await send('second-key')).statusCode).toBe(200)
    expect((await send('third-key', message({ timestamp: 1_798_000_100, parcel: { id: 555, status: { id: 11 } } }))).statusCode).toBe(200)
    expect(await found(B)).toMatchObject({ parcels: ['DELIVERED'], messages: 2 })
  })
  it('one Sendcloud account in two businesses: the parcel says whose it is', async () => {
    for (const id of [A, B]) await carrier(id, { credentialsEncrypted: keys('shared-key') })
    await parcel(B)
    expect((await send('shared-key')).statusCode).toBe(200)
    expect([await found(A), (await found(B)).parcels]).toEqual([{ parcels: [], scans: 0, messages: 0 }, ['IN_TRANSIT']])
    // Nobody has this parcel: answered, nothing written, no guess.
    expect((await send('shared-key', message({ parcel: { id: 777, status: { id: 4 } } }))).json()).toEqual({ ok: true, ignored: 'unknown_parcel' })
    expect([(await found(A)).messages, (await found(B)).messages]).toEqual([0, 1])
  })
  it('one account, and both have the parcel: refused, and both are told', async () => {
    for (const id of [A, B]) { await carrier(id, { credentialsEncrypted: keys('shared-key') }); await parcel(id) }
    expect((await send('shared-key')).json()).toEqual({ ok: true, ignored: 'two_have_parcel' })
    for (const id of [A, B]) {
      expect(await found(id)).toEqual({ parcels: ['LABEL_PRINTED'], scans: 0, messages: 0 })
      expect(await inside(id, () => db().webhookEvent.findMany({ select: { lastError: true } }))).toEqual([{ lastError: expect.stringMatching(/^Two of your businesses have the same Sendcloud account/) }])
    }
  })
  it('a wrong signature, no signature, no secret anywhere: refused, a line in the log, nothing written', async () => {
    expect((await send('any')).statusCode).toBe(503)
    await carrier(A, { webhookSecret: encryptSecret('first-secret') }); await parcel(A)
    expect((await send('any')).statusCode).toBe(401)
    expect((await app.inject({ method: 'POST', url: '/api/webhooks/sendcloud', payload: message() })).statusCode).toBe(401)
    expect(await found(A)).toEqual({ parcels: ['LABEL_PRINTED'], scans: 0, messages: 0 })
  })
  it('a Sendcloud that is switched off still hears about the parcels that are on their way', async () => {
    await carrier(B, { webhookSecret: encryptSecret('second-secret'), isActive: false }); await parcel(B)
    expect((await send('second-secret')).statusCode).toBe(200)
    expect((await found(B)).parcels).toEqual(['IN_TRANSIT'])
  })
  it('🔴 a state of the parcel that nobody knows is a scan, but it hides no problem, and Channels › Activity names it', async () => {
    await carrier(B, { webhookSecret: encryptSecret('second-secret') }); await parcel(B)
    const scan = async (id: number, words: string, timestamp: number) => expect((await send('second-secret', message({ timestamp, parcel: { id: 555, status: { id, message: words } } }))).statusCode).toBe(200)
    await scan(80, 'Unable to deliver', 1_798_000_000); await scan(4711, 'Frozen', 1_798_000_100)
    expect(await inside(B, () => db().shipment.findFirstOrThrow({ select: { lastTrackingCode: true, lastTrackingAt: true } }))).toEqual({ lastTrackingCode: 'EXCEPTION', lastTrackingAt: new Date(1_798_000_100_000) })
    expect((await found(B)).scans).toBe(2)
    expect(await inside(B, () => db().cronRun.findMany({ where: { jobName: 'unknown-channel-word' }, select: { errorMessage: true } }))).toEqual([{ errorMessage: expect.stringContaining('Sendcloud says “4711 Frozen” for the state of a parcel.') }])
  })
  it('a return on its way back is found in the same way', async () => {
    await carrier(B, { webhookSecret: encryptSecret('second-secret') })
    for (const id of [A, B]) await inside(id, () => db().return.create({ data: { id: `ret-${id}`, channel: 'SHOPIFY', rmaNumber: `TEST-RMA-${id}`, status: 'AUTHORIZED', sendcloudParcelId: '555' } }))
    expect((await send('second-secret')).json()).toMatchObject({ kind: 'return', advanced: true })
    const status = (id: string) => inside(id, async () => (await db().return.findFirstOrThrow({ select: { status: true } })).status)
    expect([await status(A), await status(B)]).toEqual(['AUTHORIZED', 'IN_TRANSIT'])
  })
})

describe('the mail to the buyer that nobody pressed for', () => {
  it('🔴 "it arrived" goes to the buyer of our own shop only with the switch for it; the parcel moves all the same', async () => {
    await carrier(B, { webhookSecret: encryptSecret('second-secret') })
    const order = await inside(B, () => db().order.create({ data: { channel: 'SHOPIFY', channelOrderId: 'TEST-PARCEL-MAIL', marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville', countryCode: 'IT' } } }))
    try {
      for (const [on, timestamp] of [['', 1_798_000_000], ['1', 1_798_000_100]] as const) {
        vi.stubEnv('NEXUS_ENABLE_AUTO_BUYER_MAILS', on); mails.length = 0
        await inside(B, async () => { await db().shipmentItem.deleteMany(); await db().trackingEvent.deleteMany(); await db().shipment.deleteMany() })
        await parcel(B); await inside(B, () => db().shipment.updateMany({ data: { orderId: order.id } }))
        expect((await send('second-secret', message({ timestamp, parcel: { id: 555, status: { id: 11 } } }))).statusCode).toBe(200)
        expect((await found(B)).parcels).toEqual(['DELIVERED'])
        if (on) await vi.waitFor(() => expect(mails).toEqual([['delivered', expect.objectContaining({ to: 'buyer@example.test' })]]))
        else { await new Promise((done) => setTimeout(done, 300)); expect(mails).toEqual([]) }
      }
    } finally {
      vi.unstubAllEnvs()
      await inside(B, async () => { await db().shipmentItem.deleteMany(); await db().trackingEvent.deleteMany(); await db().shipment.deleteMany(); await db().order.deleteMany() })
    }
  })
})

describe('what is kept', () => {
  it('🔴 the parcel and its way, never the buyer: not in the ledger, not in the scan, not in the log', async () => {
    await carrier(B, { webhookSecret: encryptSecret('second-secret') }); await parcel(B)
    await send('second-secret', message({ parcel: { ...message().parcel, expected_delivery_date: '2026-12-28' } }))
    const kept = await inside(B, async () => ({ rows: await db().webhookEvent.findMany(), scans: await db().trackingEvent.findMany() }))
    expect(kept.rows[0]).toMatchObject({ channel: 'SENDCLOUD', status: 'done', signatureOk: true, rawBody: null })
    expect(kept.scans[0].carrierRawPayload).toMatchObject({ id: 555, expected_delivery_date: '2026-12-28' })
    expect(JSON.stringify([kept, lines], (_k, v) => (typeof v === 'bigint' ? String(v) : v))).not.toMatch(/Buyer Two|Teststreet|buyer-of-two/)
  })
  it('the same message three times at once counts once', async () => {
    await carrier(B, { webhookSecret: encryptSecret('second-secret') }); await parcel(B)
    const answers = await Promise.all([1, 2, 3].map(() => send('second-secret')))
    expect(answers.map((r) => r.statusCode)).toEqual([200, 200, 200])
    expect(await found(B)).toEqual({ parcels: ['IN_TRANSIT'], scans: 1, messages: 1 })
  })
  it('a message about the integration itself proves that messages arrive', async () => {
    await carrier(B, { webhookSecret: encryptSecret('second-secret') })
    expect((await send('second-secret', { action: 'integration_connected', timestamp: 1_798_000_000 })).json()).toEqual({ ok: true, ignored: 'no_parcel' })
    expect((await found(B)).messages).toBe(1)
  })
  it('Carriers shows the secret and the last message of its own business only', async () => {
    process.env.NEXUS_SENDCLOUD_WEBHOOK_SECRET = 'server-secret'
    await carrier(A); await carrier(B, { credentialsEncrypted: keys('second-key') })
    await send('second-key', message({ parcel: { id: 999, status: { id: 4, message: 'On the way' } } }))
    const { carrierListExtras } = await import('../services/fulfillment/carrier-list.service.js')
    const page = (id: string) => inside(id, async () => (await carrierListExtras(await db().carrier.findMany())).webhook)
    expect(await page(A)).toMatchObject({ secret: 'server', lastUpdateAt: null })
    expect(await page(B)).toMatchObject({ secret: 'key', secretEnd: null, lastUpdateAt: expect.any(String), lastUpdate: 'On the way' })
  })
})

describe('the buyer’s parcel page', () => {
  const page = async (address: string) => { const r = await app.inject({ method: 'GET', url: `/api/public/track/${address}` }); return { status: r.statusCode, body: r.json() } }
  it('a number typed by hand is found in the business that sent the parcel', async () => {
    await parcel(B, { tracking: 'SECOND-1' })
    expect(await page('SECOND-1')).toMatchObject({ status: 200, body: { trackingNumber: 'SECOND-1' } })
    expect((await page('NOBODY-1')).status).toBe(404)
  })
  it('🔴 the same number in two businesses: the link of our mail says whose it is, a bare number is shown to nobody', async () => {
    process.env.NEXUS_BRANDED_TRACKING_BASE_URL = 'https://shop.example.test'; process.env.NEXUS_PUBLIC_LINK_SECRET = 'test-link-secret'
    await parcel(A); await parcel(B)
    await inside(B, () => db().shipment.updateMany({ data: { status: 'DELIVERED' } }))
    const { parcelPageUrl } = await import('../services/outside/parcel-link.js')
    const link = async (id: string) => new URL((await inside(id, async () => parcelPageUrl('TEST-TRACK-555', 'en')))!)
    const [first, second] = [await link(A), await link(B)]
    expect((await page(`${first.pathname.split('/').pop()}${first.search}`)).body).toMatchObject({ status: 'LABEL_PRINTED' })
    expect((await page(`${second.pathname.split('/').pop()}${second.search}`)).body).toMatchObject({ status: 'DELIVERED' })
    expect((await page('TEST-TRACK-555')).status).toBe(404)
    // A proof opens the parcel of the business that made it, and nothing of the other one.
    expect((await page(`TEST-TRACK-555?k=${second.searchParams.get('k')}`)).body).toMatchObject({ status: 'DELIVERED' })
    expect((await page(`TEST-TRACK-555?k=${'x'.repeat(32)}`)).status).toBe(404)
    delete process.env.NEXUS_BRANDED_TRACKING_BASE_URL; delete process.env.NEXUS_PUBLIC_LINK_SECRET
  })
  it('a business that is not active any more shows nothing', async () => {
    await database.db.exec(`INSERT INTO "Shipment" ("workspaceId", id, status, "carrierCode", "trackingNumber", "updatedAt") VALUES ('${C}', 'ship-c', 'SHIPPED', 'SENDCLOUD', 'THIRD-001', now())`)
    expect((await page('THIRD-001')).status).toBe(404)
  })
})
