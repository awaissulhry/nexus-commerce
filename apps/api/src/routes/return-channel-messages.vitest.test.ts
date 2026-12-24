/**
 * Messages that change a return (24 December 2026), each red before the repair:
 *   Shopify  a refund made in Shopify wrote no refund row, so the same order could be refunded again from Nexus; and a
 *            refund Nexus sent itself came back as a second return.
 *   Carrier  the first scan moved only a REQUESTED return: an approved one never was "on the way".
 *
 * Real SQL (PGlite, production schema). Nothing is sent.
 */
import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { business, inside, noQueue, returnsShop } from '../test-support/returns-app.js'
import { withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => noQueue(() => vi.fn()))
vi.mock('../services/credit-note.service.js', () => ({ assignCreditNoteNumber: vi.fn(async () => null) }))
const { handleRefundCreate } = await import('./shopify-webhooks.js')
const { refundableOn } = await import('../services/refunds/issue-refund.service.js')
const { sendcloudWebhookRoutes } = await import('./sendcloud-webhooks.routes.js')

let shop: Awaited<ReturnType<typeof returnsShop>>
let app: FastifyInstance
const message = (id: number, orderNumber: string, data: Record<string, unknown> = {}) => ({
  id, order_id: orderNumber, created_at: '2026-12-20T10:00:00Z', note: 'Too small',
  refund_line_items: [{ quantity: 1, subtotal: '40.00', restock_type: 'return', subtotal_set: { shop_money: { amount: '40.00', currency_code: 'EUR' } }, line_item: { sku: 'TEST-SKU' } }],
  transactions: [{ kind: 'refund', status: 'success', amount: '45.00' }], ...data,
})
const refundMessage = (body: unknown) => inside(() => handleRefundCreate(body as never))

beforeAll(async () => {
  vi.stubEnv('NEXUS_SENDCLOUD_WEBHOOK_SECRET', 'test-secret')
  database = await formulaDatabase()
  shop = await returnsShop(database)
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register(sendcloudWebhookRoutes)
  await app.ready()
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

describe('a refund made in Shopify', () => {
  it('🔴 counts for what is still refundable, with everything that was paid; the goods are expected', async () => {
    const order = await shop.order({ channel: 'SHOPIFY', channelOrderId: '7001' })
    const made = await refundMessage(message(1, '7001'))
    expect(made.kind).toBe('created')
    expect(await inside(() => refundableOn(order.id))).toMatchObject({ paidCents: 10000, refundedCents: 4500, leftCents: 5500 })
    expect(await shop.row(made.returnId!)).toMatchObject({ status: 'REFUNDED', authorizedAt: expect.any(Date), refunds: [{ channelStatus: 'POSTED', confirmedHow: 'SHOPIFY', channelRefundId: '1' }] })
    expect((await refundMessage(message(1, '7001'))).kind).toBe('duplicate')
  })

  it('🔴 a refund Nexus sent itself is not a second return', async () => {
    const order = await shop.order({ channel: 'SHOPIFY', channelOrderId: '7002' })
    const id = await shop.ret(order, { refundStatus: 'REFUNDED' })
    await inside(() => shop.db.refund.create({ data: { returnId: id, amountCents: 4500, channel: 'SHOPIFY', channelStatus: 'POSTED', channelRefundId: 'gid://shopify/Refund/2' } as never }))
    expect(await refundMessage(message(2, '7002'))).toEqual({ kind: 'duplicate', returnId: id })
    expect(await inside(() => shop.db.return.count({ where: { orderId: order.id } }))).toBe(1)
  })

  it('it confirms a refund Nexus sent and got no answer for', async () => {
    const order = await shop.order({ channel: 'SHOPIFY', channelOrderId: '7003' })
    const id = await shop.ret(order, { refundStatus: 'CHANNEL_UNKNOWN' })
    await inside(() => shop.db.refund.create({ data: { returnId: id, amountCents: 4500, channel: 'SHOPIFY', channelStatus: 'UNKNOWN' } as never }))
    expect(await refundMessage(message(3, '7003'))).toEqual({ kind: 'duplicate', returnId: id })
    expect(await shop.row(id)).toMatchObject({ status: 'REFUNDED', refunds: [{ channelStatus: 'POSTED', channelRefundId: 'gid://shopify/Refund/3' }] })
  })
})

describe('the carrier\'s first scan', () => {
  const scan = (parcelId: string) => {
    const body = JSON.stringify({ action: 'parcel_status_changed', parcel: { id: Number(parcelId), tracking_number: 'T1', status: { id: 3, message: 'En route' } } })
    return app.inject({ method: 'POST', url: '/api/webhooks/sendcloud', headers: { 'content-type': 'application/json', 'sendcloud-signature': createHmac('sha256', 'test-secret').update(body).digest('hex') }, payload: body })
  }
  it('🔴 moves an approved return to "in transit"; a refunded one keeps REFUNDED and gets the time', async () => {
    const approved = await shop.ret(await shop.order(), { status: 'AUTHORIZED', receivedAt: null, sendcloudParcelId: '501' })
    expect((await scan('501')).json()).toMatchObject({ kind: 'return', advanced: true })
    expect(await shop.row(approved)).toMatchObject({ status: 'IN_TRANSIT', inTransitAt: expect.any(Date) })
    const refunded = await shop.ret(await shop.order(), { status: 'REFUNDED', refundStatus: 'REFUNDED', receivedAt: null, sendcloudParcelId: '502' })
    await scan('502')
    expect(await shop.row(refunded)).toMatchObject({ status: 'REFUNDED', inTransitAt: expect.any(Date) })
  })
})
