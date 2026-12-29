/**
 * Outbound v2 (ov2/api-buyer-draft) — "Contact buyer" saves a DRAFT, never sends. Through the real route plugin, the real
 * RBAC hook (enforce) and the real command receipts, on real SQL (PGlite, production schema and policies). The e-mail
 * transport and the marketplace senders are spies that must stay silent. Invented ids, names and addresses only.
 *
 *   draft       POST /api/orders/:id/buyer-messages/draft → one BuyerMessage DRAFT row (via app, no sender), one AuditLog
 *               'buyer-message.draft' naming the person, no e-mail, no marketplace call, no event
 *   refused     an Amazon order without a template, an unknown order, no template and no text → 400 { error }, no row
 *   list        GET /api/orders/:id/buyer-messages → newest first; unknown order 404
 *   double      the same Idempotency-Key twice → one row, the answer replayed
 *   permission  orders.edit saves, orders.view alone may not; orders.view reads
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null,
  searchIndexQueue: null, readCacheQueue: null, readinessQueue: null,
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
const sends = vi.hoisted(() => ({ email: vi.fn(), amazon: vi.fn(), ebay: vi.fn() }))
vi.mock('../services/email/transport.js', async (original) => ({ ...(await original<object>()),
  sendEmail: sends.email,
  defaultFrom: () => 'Test shop <ship@example.test>',
  __test: { isReal: () => false },
}))
vi.mock('../services/comms/marketplace-messaging.service.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendAmazonMessage: sends.amazon,
  sendEbayMemberMessage: sends.ebay,
}))

import { rbacHook } from '../lib/auth/rbac-hook.js'
import { registerCommandIdempotency } from '../lib/command-idempotency.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const USER = 'test-user-draft'
const EDITOR = [F.ordersView, F.ordersEdit].join(',')
const VIEWER = F.ordersView
let app: FastifyInstance
const ids: Record<string, string> = {}
let seq = 0

async function order(data: Record<string, unknown>) {
  return inside(async () => (await database.client.order.create({
    data: {
      channel: 'SHOPIFY', channelOrderId: `TEST-DRAFT-${++seq}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00',
      customerName: 'Testa Persona', customerEmail: `testa.persona.${seq}@example.test`, shippingAddress: { city: 'Testville', countryCode: 'IT' }, ...data,
    } as never,
  })).id)
}

type Json = any
async function call(method: 'GET' | 'POST', url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, payload: payload as never, headers: { 'x-test-permissions': EDITOR, ...headers } })
  return { status: response.statusCode, body: response.body ? response.json() : null }
}
const rowsOf = (orderId: string) => inside(() => database.client.buyerMessage.findMany({ where: { orderId } }))
const auditsOf = (entityId: string) => inside(() => database.client.auditLog.findMany({ where: { entityId } }))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(() => database.client.brandSettings.create({ data: { contactEmail: 'shop@example.test' } }))
  ids.shopify = await order({})
  ids.amazon = await order({ channel: 'AMAZON' })
  ids.listed = await order({})
  ids.twice = await order({})
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    const named = request.headers['x-test-permissions']
    request.__sessionLoaded = true
    request.authUser = { id: USER, email: 'draft@example.test' } as never
    request.__rbacResolved = { isOwner: false, permissions: new Set(typeof named === 'string' ? named.split(',') : []) } as never
    withWorkspace(business, done)
  })
  app.addHook('preHandler', rbacHook)
  registerCommandIdempotency(app)
  await app.register((await import('./order-buyer-messages.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce') })
afterAll(async () => {
  vi.unstubAllEnvs()
  await app?.close()
  await database?.close()
}, 30_000)

describe('Outbound v2 — Contact buyer saves a draft', () => {
  it('draft: one DRAFT row and one audit row; nothing is sent, no event', async () => {
    const { status, body } = await call('POST', `/api/orders/${ids.shopify}/buyer-messages/draft`, { template: 'delay-apology', message: 'Two more days.' })
    expect(status, JSON.stringify(body)).toBe(200)
    expect(body).toMatchObject({ id: expect.any(String), status: 'DRAFT', route: 'EMAIL', language: 'it', template: 'delay-apology', to: { firstName: 'Testa' } })
    expect(body.body).toMatch(/^Ci scusiamo: il suo ordine TEST-DRAFT-\d+ partirà[\s\S]*\n\nTwo more days\.$/)
    expect(body.internal).toBeUndefined()
    expect(JSON.stringify(body)).not.toMatch(/Persona|testa\.persona/)
    expect(await rowsOf(ids.shopify)).toEqual([expect.objectContaining({ id: body.id, status: 'DRAFT', via: 'app', sentByUserId: null, sentAt: null, route: 'EMAIL', channel: 'SHOPIFY' })])
    expect(await auditsOf(body.id)).toEqual([expect.objectContaining({ action: 'buyer-message.draft', entityType: 'BuyerMessage', userId: USER })])
    expect(sends.email).not.toHaveBeenCalled()
    expect(sends.amazon).not.toHaveBeenCalled()
    expect(sends.ebay).not.toHaveBeenCalled()
    expect(await inside(() => database.client.eventOutbox.count({ where: { type: 'customer.message.sent' } }))).toBe(0)
  })

  it('an Amazon order with a template is a draft too (Amazon route), never sent to Amazon', async () => {
    const { status, body } = await call('POST', `/api/orders/${ids.amazon}/buyer-messages/draft`, { template: 'address-check' })
    expect(status, JSON.stringify(body)).toBe(200)
    expect(body).toMatchObject({ status: 'DRAFT', route: 'AMAZON' })
    expect(body.body).toMatch(/Può rispondere a questo messaggio\?$/)
    expect(sends.amazon).not.toHaveBeenCalled()
  })

  it('the draft stands in a chat of Messages: its thread comes back, one chat per order', async () => {
    const first = await call('POST', `/api/orders/${ids.shopify}/buyer-messages/draft`, { message: 'One more note.' })
    const second = await call('POST', `/api/orders/${ids.shopify}/buyer-messages/draft`, { message: 'And another.' })
    expect(first.body.threadId).toEqual(expect.any(String))
    expect(second.body.threadId).toBe(first.body.threadId)
    const thread = await inside(() => database.client.buyerThread.findUnique({ where: { id: first.body.threadId } }))
    expect(thread).toMatchObject({ channel: 'SHOPIFY', orderId: ids.shopify, state: 'WAITING', buyerName: 'Testa Persona', language: 'it', lastWords: 'And another.' })
  })

  it('refused with the send\'s own sentence: Amazon without a template, unknown order, nothing to say, a non-text field', async () => {
    const before = (await rowsOf(ids.amazon)).length
    const amazon = await call('POST', `/api/orders/${ids.amazon}/buyer-messages/draft`, { message: 'Hello' })
    expect(amazon).toEqual({ status: 400, body: { error: expect.stringMatching(/is an Amazon order: Amazon allows only its own message kinds, so name a template/) } })
    expect(await rowsOf(ids.amazon)).toHaveLength(before)
    expect(await call('POST', '/api/orders/test-no-such-order/buyer-messages/draft', { message: 'Hello' })).toEqual({ status: 400, body: { error: 'Order not found' } })
    expect((await call('POST', `/api/orders/${ids.listed}/buyer-messages/draft`, {})).body.error).toMatch(/name a template or write a message/)
    expect((await call('POST', `/api/orders/${ids.listed}/buyer-messages/draft`, { message: 42 })).status).toBe(400)
    expect(await rowsOf(ids.listed)).toEqual([])
  })

  it('list: newest first; an unknown order is 404', async () => {
    const first = await call('POST', `/api/orders/${ids.listed}/buyer-messages/draft`, { message: 'First note.' })
    const second = await call('POST', `/api/orders/${ids.listed}/buyer-messages/draft`, { message: 'Second note.' })
    const { status, body } = await call('GET', `/api/orders/${ids.listed}/buyer-messages`, undefined, { 'x-test-permissions': VIEWER })
    expect(status).toBe(200)
    expect(body.items.map((m: Json) => m.id)).toEqual([second.body.id, first.body.id])
    expect(body.items[0]).toMatchObject({ status: 'DRAFT', body: 'Second note.', via: 'app', sentByUserId: null })
    expect((await call('GET', '/api/orders/test-no-such-order/buyer-messages')).status).toBe(404)
  })

  it('the same Idempotency-Key twice saves one draft and replays the answer', async () => {
    const payload = { message: 'Only once.' }
    const first = await call('POST', `/api/orders/${ids.twice}/buyer-messages/draft`, payload, { 'idempotency-key': 'draft-once' })
    const again = await call('POST', `/api/orders/${ids.twice}/buyer-messages/draft`, payload, { 'idempotency-key': 'draft-once' })
    expect(first.status).toBe(200)
    expect(again).toEqual(first)
    expect(await rowsOf(ids.twice)).toHaveLength(1)
  })

  it('permission: orders.view alone may not save a draft', async () => {
    const refused = await call('POST', `/api/orders/${ids.twice}/buyer-messages/draft`, { message: 'Nope.' }, { 'x-test-permissions': VIEWER })
    expect(refused.status).toBe(403)
    expect(await rowsOf(ids.twice)).toHaveLength(1)
  })
})
