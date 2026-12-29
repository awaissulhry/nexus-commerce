/**
 * A review rule a person starts by hand ("Test run", then "Queue these N"): it asks the buyers that the clock would ask, and N is the
 * number of mails that go out. The parcel of a swap is no sale: its buyer was asked for the first order. Real SQL (PGlite, production
 * schema), the real routes and the real sender; the mail itself is a mock.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { business, inside, noQueue } from '../test-support/returns-app.js'
import { withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => noQueue(() => vi.fn()))
const mails = vi.hoisted(() => [] as string[])
vi.mock('../services/reviews/review-request-email.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), sendReviewRequestEmail: async (mail: { to: string }) => { mails.push(mail.to); return { ok: true, dryRun: false } } }))

const { runReviewMailerOnce } = await import('../jobs/review-request-mailer.job.js')
const { schedulePendingOrders } = await import('../services/reviews/review-scheduler.service.js')

vi.setConfig({ testTimeout: 30_000 })
let app: FastifyInstance
let n = 0
const DAY = 86_400_000
const order = (id: string, data: Record<string, unknown> = {}) => inside(() => database.client.order.create({ data: {
  id, channel: 'SHOPIFY', channelOrderId: `TEST-${id}-${++n}`, status: 'DELIVERED', totalPrice: '80.00', currencyCode: 'EUR', customerName: 'Test Buyer', customerEmail: `${id}@example.test`, shippingAddress: { countryCode: 'IT' }, purchaseDate: new Date(Date.now() - 20 * DAY), createdAt: new Date(Date.now() - 20 * DAY), deliveredAt: new Date(Date.now() - 12 * DAY), ...data,
} as never }))
const rule = (id: string, data: Record<string, unknown> = {}) => inside(() => database.client.reviewRule.create({ data: { id, name: id, scope: 'SHOPIFY', minDaysSinceDelivery: 4, maxDaysSinceDelivery: 25, sendDelayDays: 7, ...data } as never }))
const post = async (url: string) => { const r = await app.inject({ method: 'POST', url: `/api${url}` }); expect(r.statusCode, r.body).toBe(200); return r.json() }
/** Everything that was queued goes out now. */
async function mailed(): Promise<string[]> {
  const queued = await inside(() => database.client.reviewRequest.findMany({ where: { status: 'SCHEDULED' }, select: { id: true } }))
  await inside(() => database.client.reviewRequest.updateMany({ where: { status: 'SCHEDULED' }, data: { scheduledFor: new Date(Date.now() - 60_000) } }))
  mails.length = 0
  await inside(() => runReviewMailerOnce({ onlyIds: queued.map((r) => r.id) }))
  return [...mails].sort()
}

beforeAll(async () => {
  database = await formulaDatabase()
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('./orders-reviews.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)
beforeEach(() => inside(async () => { await database.client.reviewRequest.deleteMany(); await database.client.return.deleteMany(); await database.client.order.deleteMany(); await database.client.reviewRule.deleteMany() }))

describe('"Queue these" of a review rule', () => {
  it('🔴 the parcel of a swap, and any order made by hand, is never asked: as on the way by the clock', async () => {
    await rule('by-hand', { scope: 'MANUAL' })
    await order('swap', { channel: 'MANUAL', channelOrderId: 'SWAP-RMA-1-L', totalPrice: '0', replacesReturnId: 'first-return' })
    await order('typed', { channel: 'MANUAL' })
    // The clock asks neither.
    expect(await inside(() => schedulePendingOrders())).toMatchObject({ examined: 0, scheduled: 0 })
    const tried = await post('/review-rules/by-hand/dry-run')
    expect(tried).toMatchObject({ matchCount: 0, sample: [], held: 'Nexus asks only Amazon and Shopify buyers for a review, so this rule finds no orders.' })
    expect(await post('/review-rules/by-hand/run')).toMatchObject({ enqueued: 0, totalMatches: 0 })
    expect(await mailed()).toEqual([])
  })

  it('🔴 the number on the button is the number of mails: what the sender or another rule would take out is not in it', async () => {
    await rule('shop')
    await rule('gloves', { productTypes: ['gloves'] })
    await inside(() => database.client.product.create({ data: { id: 'glove', sku: 'TEST-GLOVE', name: 'Test glove', basePrice: 80, productType: 'gloves' } as never }))
    await order('fine'); await order('fine-too')
    await order('no-mail', { customerEmail: '' })
    await order('cancelled', { status: 'CANCELLED' })
    await order('refunded', { returns: { create: [{ channel: 'SHOPIFY', status: 'REFUNDED', refundStatus: 'REFUNDED' }] } })
    await order('comes-back', { returns: { create: [{ channel: 'SHOPIFY', status: 'IN_TRANSIT' }] } })
    await order('glove-order', { items: { create: [{ sku: 'TEST-GLOVE', productId: 'glove', quantity: 1, price: '80.00' }] } })
    const tried = await post('/review-rules/shop/dry-run')
    expect(tried).toMatchObject({ held: null, matchCount: 2, leftOut: { elsewhere: 1, skipped: 4, heldOut: 0 } })
    expect(tried.sample.map((o: { orderId: string }) => o.orderId).sort()).toEqual(['fine', 'fine-too'])
    expect(await post('/review-rules/shop/run')).toMatchObject({ enqueued: tried.matchCount, decidedElsewhere: 1, skipped: 4 })
    expect(await mailed()).toEqual(['fine-too@example.test', 'fine@example.test'])
    // They have their request now: nothing is left to queue.
    expect(await post('/review-rules/shop/dry-run')).toMatchObject({ matchCount: 0 })
  })
})
