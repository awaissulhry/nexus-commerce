/**
 * What a button for many orders asks before it works, and the Undo of "Release", on real SQL (PGlite, production schema and policies) and
 * through the real routes. Until 27 December 2026 "Release" ran at once over an order that a person held with a reason, and "Mark
 * shipped" named none of the orders that wait. Invented people and things only.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, redis: { connection: null } }
})
const broken = vi.hoisted(() => ({ stock: false }))
vi.mock('../fulfillment/ship-readiness.js', async (original) => {
  const real = await original<typeof import('../fulfillment/ship-readiness.js')>()
  return { ...real, loadShipReadiness: (...args: Parameters<typeof real.loadShipReadiness>) => (broken.stock ? Promise.reject(new Error('down')) : real.loadShipReadiness(...args)) }
})

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const HOUR = 3_600_000
const at = (h: number) => new Date(Math.floor(Date.now() / 1000) * 1000 + h * HOUR)
let app: FastifyInstance
let user = 'user-1'
const post = async (url: string, payload: unknown) => { const res = await app.inject({ method: 'POST', url: `/api${url}`, payload: payload as object }); return { status: res.statusCode, body: res.json() } }
const ask = async (act: 'release' | 'shipped', orderIds: string[]) => { const { status, body } = await post('/orders/bulk-ask', { act, orderIds }); expect(status, JSON.stringify(body)).toBe(200); return body as { lines: Array<{ id: string; number: string; buyer: string | null; why: string; can: boolean }>; go: string[]; closed: number; stockKnown: boolean } }
const whys = (answer: Awaited<ReturnType<typeof ask>>) => Object.fromEntries(answer.lines.map((line) => [line.id, line.why]))

async function order(id: string, over: Record<string, unknown> = {}, parcel?: Record<string, unknown>, sku = 'boots-42') {
  await inside(async () => {
    await db().order.create({ data: {
      id, channel: 'SHOPIFY', channelOrderId: id.toUpperCase(), marketplace: 'IT', status: 'PROCESSING', totalPrice: '100', currencyCode: 'EUR', customerName: 'Marco Prova', customerEmail: `${id}@example.test`, purchaseDate: at(-24), shipByDate: at(50),
      shippingAddress: { address1: 'Via Prova 1', city: 'Torino', zip: '10100', country_code: 'IT' }, items: { create: [{ sku, quantity: 1, price: '100', productId: sku }] }, ...over,
    } })
    if (parcel) await db().shipment.create({ data: { id: `${id}-s`, orderId: id, warehouseId: 'wh', carrierCode: 'MANUAL', status: 'DRAFT', ...parcel } })
  })
  return id
}
const chat = (orderId: string, over: Record<string, unknown>) => inside(() => db().buyerThread.create({ data: { channel: 'SHOPIFY', threadKey: `order:${orderId}`, orderId, state: 'TO_ANSWER', answerSince: at(-20), lastInAt: at(-20), ...over } }))
const held = (reason: string, over: Record<string, unknown> = {}) => ({ status: 'ON_HOLD', heldAt: at(-3), heldReason: reason, ...over })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { id: 'wh', code: 'IT-PROVA', name: 'Magazzino', isDefault: true, addressLine1: 'x', city: 'x', postalCode: '1', country: 'IT' } })
    await db().stockLocation.create({ data: { id: 'here', code: 'HERE', name: 'here', type: 'WAREHOUSE', isActive: true, warehouseId: 'wh' } })
    await db().product.create({ data: { id: 'boots', sku: 'boots', name: 'Stivale Prova', basePrice: '1', isParent: true } })
    for (const [size, here] of [['42', 50], ['43', 0]] as const) {
      await db().product.create({ data: { id: `boots-${size}`, sku: `boots-${size}`, name: `Stivale ${size}`, basePrice: '1', parentId: 'boots', variantAttributes: { Taglia: size } } })
      await db().stockLevel.create({ data: { productId: `boots-${size}`, locationId: 'here', quantity: here, available: here } })
    }
  })
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { (request as unknown as { authUser: unknown }).authUser = { id: user }; withWorkspace(business, done) })
  await app.register((await import('../../routes/orders-desk.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
  await app.register((await import('../../routes/orders.routes.js')).ordersRoutes)
  await app.ready()
}, 240_000)
afterEach(() => { broken.stock = false; user = 'user-1'; vi.unstubAllEnvs() })
afterAll(async () => { await app?.close(); await database?.close() })

const QUEUE = '/fulfillment/outbound/orders'

describe('"Release" for many', () => {
  it('🔴 names each order that a person held, or that waits for an answer, with its reason; what only waited for stock that is here now goes without a question', async () => {
    await order('r-hold'); await post(`${QUEUE}/snooze`, { orderIds: ['r-hold'], hold: true, reason: 'Taglia da confermare', until: at(20).toISOString() })
    await order('r-parcel', {}, held('Check the buyer'))
    await order('r-asked', { shipSnoozeKind: 'SIZE_CHECK', shipSnoozedUntil: at(20) })
    await order('r-size', {}, held('Another reason')); await chat('r-size', { topic: 'SIZE', sizeAnswer: { kind: 'OTHER', size: '43', by: 'RULE' } })
    await order('r-stock', {}, held('Waiting for stock'))
    await order('r-empty', {}, held('Waiting for stock'), 'boots-43')
    await order('r-free'); await order('r-paid', {}, held('Label bought at the carrier but not recorded: x'))
    const answer = await ask('release', ['r-hold', 'r-parcel', 'r-asked', 'r-size', 'r-stock', 'r-empty', 'r-free', 'r-paid', 'nobody'])
    expect(whys(answer)).toEqual({
      'r-hold': 'On hold: Taglia da confermare', 'r-parcel': 'On hold: Check the buyer', 'r-asked': 'We asked the buyer if the size is right',
      'r-size': 'On hold: Another reason. The buyer wants size 43, not 42', 'r-empty': 'Waiting for stock',
    })
    expect(answer.lines[0]).toMatchObject({ number: 'R-HOLD', buyer: 'Marco P.', can: true })
    expect(answer.go, 'the only one the press works on without a question').toEqual(['r-stock'])
  })
  it('🔴 Undo puts the hold back exactly: the same reason, the same end, the same person', async () => {
    const until = at(20)
    await order('u-wait'); await post(`${QUEUE}/snooze`, { orderIds: ['u-wait'], hold: true, reason: 'Taglia da confermare', until: until.toISOString() })
    await order('u-parcel', {}, held('Check the buyer'))
    const WAIT = { shipSnoozedUntil: true, shipSnoozeKind: true, shipSnoozeReason: true, shipSnoozedBy: true, shipSnoozeRunId: true }, PARCEL = { status: true, heldReason: true, heldAt: true }
    const now = () => inside(async () => [await db().order.findUnique({ where: { id: 'u-wait' }, select: WAIT }), await db().shipment.findUnique({ where: { id: 'u-parcel-s' }, select: PARCEL })])
    const before = await now()
    expect(before[0]).toMatchObject({ shipSnoozedUntil: until, shipSnoozeReason: 'Taglia da confermare', shipSnoozedBy: 'user-1' })
    user = 'user-2'
    const released = await post(`${QUEUE}/release`, { orderIds: ['u-wait', 'u-parcel'] })
    expect(released.body).toMatchObject({ released: 2, undo: ['u-wait', 'u-parcel'] })
    expect((await now())[1]).toMatchObject({ status: 'DRAFT', heldReason: null })
    expect((await post(`${QUEUE}/release/undo`, { orderIds: released.body.undo })).body).toEqual({ held: 2, skipped: [] })
    expect(await now()).toEqual(before)
    // A second press of the same Undo changes nothing.
    expect((await post(`${QUEUE}/release/undo`, { orderIds: ['u-wait', 'u-parcel'] })).body).toMatchObject({ held: 0 })
    expect(await now()).toEqual(before)
  })
  it('no Undo is offered for what cannot come back as it was; and an Undo never stops a parcel that went on meanwhile', async () => {
    await order('n-label', {}, held('Look at it', { labelUrl: 'https://label.example.test/1.pdf', carrierCode: 'SENDCLOUD' }))
    await order('n-channel', { status: 'ON_HOLD' }, held('Look at it'))
    expect((await post(`${QUEUE}/release`, { orderIds: ['n-label', 'n-channel'] })).body).toMatchObject({ released: 2 })
    expect((await post(`${QUEUE}/release/undo`, { orderIds: ['n-label', 'n-channel'] })).body).toMatchObject({ held: 0, skipped: [{ orderId: 'n-label' }, { orderId: 'n-channel' }] })
    await order('n-gone', {}, held('Look at it')); await post(`${QUEUE}/release`, { orderIds: ['n-gone'] })
    await inside(() => db().shipment.update({ where: { id: 'n-gone-s' }, data: { status: 'SHIPPED' } }))
    expect((await post(`${QUEUE}/release/undo`, { orderIds: ['n-gone'] })).body).toMatchObject({ held: 0, skipped: [{ orderId: 'n-gone', detail: expect.any(String) }] })
    expect(await inside(async () => (await db().shipment.findUnique({ where: { id: 'n-gone-s' } })).status)).toBe('SHIPPED')
    expect((await post(`${QUEUE}/release/undo`, { orderIds: ['r-free'] })).body, 'nobody released it').toMatchObject({ held: 0, skipped: [{ orderId: 'r-free' }] })
  })
})

describe('"Mark shipped" for many', () => {
  it('🔴 names the orders that wait and the ones whose goods are not here; the server says which of them a person can take along all the same', async () => {
    await order('s-ok')
    await order('s-hold'); await post(`${QUEUE}/snooze`, { orderIds: ['s-hold'], hold: true, reason: 'Taglia da confermare' })
    await order('s-parcel', {}, held('Check the buyer'))
    await order('s-size'); await chat('s-size', { topic: 'SIZE', sizeAnswer: { kind: 'OTHER', size: '43', by: 'RULE' } })
    await order('s-cancel', { channel: 'EBAY', ebayMetadata: { buyerCancels: true } })
    await order('s-open', { cancelOpen: 'ASKED' })
    await order('s-short', {}, undefined, 'boots-43')
    await order('s-unpaid', { status: 'PENDING', shopifyMetadata: { financial_status: 'pending', payment_gateway_names: ['Bonifico'] } })
    await order('s-nolabel', {}, { carrierCode: 'SENDCLOUD', status: 'PACKED' })
    await order('s-part', { status: 'PARTIALLY_SHIPPED' })
    await order('s-left', { status: 'SHIPPED' }); await order('s-off', { status: 'CANCELLED' })
    const answer = await ask('shipped', ['s-ok', 's-hold', 's-parcel', 's-size', 's-cancel', 's-open', 's-short', 's-unpaid', 's-nolabel', 's-part', 's-left', 's-off', 'nobody'])
    expect(whys(answer)).toEqual({
      's-hold': 'On hold: Taglia da confermare', 's-parcel': 'On hold: Check the buyer', 's-size': 'The buyer wants size 43, not 42', 's-cancel': 'The buyer pressed Cancel on eBay',
      's-open': 'A cancel of this order is asked at the channel, and the answer is not there yet', 's-short': 'Size 43 is not here', 's-unpaid': 'Not paid yet, says the channel', 's-nolabel': 'Its parcel has no label yet',
      's-part': 'Part of this order has left, and Nexus has no parcel of the rest. Open the order',
    })
    expect(answer.lines.filter((line) => line.can).map((line) => line.id)).toEqual(['s-size', 's-cancel', 's-short', 's-unpaid'])
    expect([answer.go, answer.closed, answer.stockKnown]).toEqual([['s-ok'], 3, true])
    // What the question calls impossible is what the server refuses, and nothing else.
    const never = answer.lines.filter((line) => !line.can).map((line) => line.id)
    const pressed = (await post('/orders/bulk-mark-shipped', { orderIds: never })).body
    expect([pressed.updated, pressed.refused.map((one: { orderId: string }) => one.orderId)]).toEqual([0, never])
  })
  it('the stock cannot be read: the question comes all the same, and says so', async () => {
    broken.stock = true
    expect(await ask('shipped', ['s-ok', 's-size'])).toMatchObject({ lines: [{ id: 's-size' }], go: ['s-ok'], stockKnown: false })
  })
  it('🔴 a marked order whose pieces did not leave the stock is named with its pieces', async () => {
    vi.stubEnv('NEXUS_SHIP_TAKES_STOCK', '1')
    await order('m-short', {}, undefined, 'boots-43')
    const { body } = await post('/orders/bulk-mark-shipped', { orderIds: ['m-short'] })
    expect(body).toMatchObject({ updated: 1, refused: [], untaken: [{ orderId: 'm-short', sku: 'boots-43', units: 1 }] })
  })
  it('an unknown act, or no order, is refused', async () => {
    expect((await post('/orders/bulk-ask', { act: 'other', orderIds: ['s-ok'] })).status).toBe(400)
    expect((await post('/orders/bulk-ask', { act: 'release', orderIds: [] })).status).toBe(400)
  })
})
