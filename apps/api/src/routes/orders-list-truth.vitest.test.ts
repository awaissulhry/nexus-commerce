/**
 * Orders, the list, its counts and its export are ONE reading of the same question: what the screen shows is what the file
 * holds and what the numbers count. Real SQL (PGlite, production schema) and the real routes; invented orders only.
 *
 * Until 2026-12-24: "to 24 December" left the 24th out; the export knew neither "no invoice", "has return", "has refund",
 * the order type nor the sort, and added cancelled orders; "has return" was applied after the page was cut; "sort by buyer"
 * sorted by e-mail; the search promised titles and did not look there; and "Mark shipped" passed over every order that was
 * to ship, without a word.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
let app: FastifyInstance
const db = () => database.client
const get = async (url: string) => { const res = await app.inject({ method: 'GET', url: `/api/orders${url}` }); expect(res.statusCode, res.body).toBe(200); return res }
const list = async (query: string) => (await get(`?pageSize=50&${query}`)).json() as { orders: Array<{ channelOrderId: string }>; total: number; totalPages: number }
const numbers = async (query: string) => (await list(query)).orders.map((o) => o.channelOrderId)
/** The order numbers of the file, in its order. */
const file = async (query: string) => (await get(`/export.csv?${query}`)).body.trim().split('\n').slice(1).map((line) => /T-[A-Z]+/.exec(line)?.[0])

const ORDERS = [
  // 23:30 in Italy on 24 December.
  { number: 'T-EVE', day: '2026-12-24T22:30:00Z', name: 'Zora Prova', email: 'a@example.test', status: 'PROCESSING', price: '30.00' },
  { number: 'T-MORNING', day: '2026-12-24T07:00:00Z', name: 'Ada Prova', email: 'z@example.test', status: 'SHIPPED', price: '10.00', back: 'REQUESTED' },
  { number: 'T-NEXT', day: '2026-12-24T23:30:00Z', name: 'Mara Prova', email: 'm@example.test', status: 'PROCESSING', price: '20.00' }, // the 25th in Italy
  { number: 'T-GONE', day: '2026-12-20T10:00:00Z', name: 'Cara Prova', email: 'c@example.test', status: 'CANCELLED', price: '40.00' },
  { number: 'T-OLD', day: '2026-12-01T10:00:00Z', name: 'Bea Prova', email: 'b@example.test', status: 'DELIVERED', price: '50.00', back: 'RESTOCKED', paidBack: true, prime: true },
]

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { id: 'wh', code: 'WH', name: 'Test', isDefault: true, addressLine1: 'x', city: 'x', postalCode: '1', country: 'IT' } as never })
    await db().product.create({ data: { id: 'p1', sku: 'TEST-P1', name: 'Giacca Tempesta', basePrice: '10' } as never })
    for (const o of ORDERS) {
      const id = o.number.toLowerCase()
      await db().order.create({ data: {
        id, channel: 'SHOPIFY', channelOrderId: o.number, marketplace: 'IT', status: o.status, totalPrice: o.price, currencyCode: 'EUR', customerName: o.name, customerEmail: o.email, purchaseDate: new Date(o.day), isPrime: o.prime ?? null,
        shippingAddress: { address1: 'Via Prova 1', city: 'Provaville', zip: '00100', country_code: 'IT' }, items: { create: [{ sku: `SKU-${o.number}`, quantity: 1, price: o.price, ...(o.number === 'T-OLD' ? { productId: 'p1' } : {}) }] },
      } as never })
      if (o.back) await db().return.create({ data: { orderId: id, channel: 'SHOPIFY', rmaNumber: `RMA-${o.number}`, status: o.back, ...(o.paidBack ? { refundStatus: 'REFUNDED', refunds: { create: [{ amountCents: 5000, channel: 'SHOPIFY', channelStatus: 'POSTED' }] } } : {}) } as never })
    }
    await db().shipment.create({ data: { orderId: 't-old', carrierCode: 'MANUAL', status: 'DELIVERED', trackingNumber: 'PARCEL123', shippedAt: new Date('2026-12-02') } as never })
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
  await app.register((await import('./orders.routes.js')).ordersRoutes)
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() })

describe('the days', () => {
  it('🔴 "from 24 to 24 December" is the whole 24th, on the clock of the business: list, counts, buttons and file', async () => {
    const day = 'dateFrom=2026-12-24&dateTo=2026-12-24'
    expect(await numbers(day)).toEqual(['T-EVE', 'T-MORNING'])
    expect(await file(day)).toEqual(['T-EVE', 'T-MORNING'])
    expect((await get(`/stats?${day}`)).json()).toMatchObject({ total: 2, unshipped: 1, shipped: 1 })
    expect((await get(`/facets?${day}`)).json().channels).toEqual([{ value: 'SHOPIFY', count: 2 }])
  })
  it('an exact moment stays exact (links of other pages send one)', async () => {
    expect(await numbers('dateFrom=2026-12-24T08:00:00.000Z&dateTo=2026-12-24T23:00:00.000Z')).toEqual(['T-EVE'])
  })
})

describe('🔴 the file holds exactly the rows of the screen, in the same order', () => {
  it.each([
    ['All: without the cancelled ones', ''], ['the cancelled ones', 'status=CANCELLED'], ['no invoice', 'noInvoice=true'], ['has a return', 'hasReturn=true'], ['has none', 'hasReturn=false'], ['money went back', 'hasRefund=true'],
    ['Prime', 'orderType=PRIME'], ['not Prime', 'orderType=STANDARD'], ['by price', 'sortBy=totalPrice&sortDir=asc'], ['by buyer', 'sortBy=customer&sortDir=asc'], ['the last week', 'dateRange=7d'], ['found by a word', 'search=tempesta'],
  ])('%s', async (_name, query) => {
    expect(await file(query)).toEqual(await numbers(query))
  })
})

describe('filters', () => {
  it('🔴 "has a return" counts and pages what it shows', async () => {
    expect(await list('hasReturn=true')).toMatchObject({ total: 1, totalPages: 1, orders: [{ channelOrderId: 'T-MORNING' }] })
    const page = (await get('?pageSize=1&page=1&hasReturn=true')).json()
    expect(page).toMatchObject({ total: 1, totalPages: 1, orders: [{ channelOrderId: 'T-MORNING' }] })
    expect((await list('hasReturn=false')).total).toBe(3)
  })
  it('"money went back" knows the refunds of Nexus too, not only the records of a channel', async () => {
    expect(await list('hasRefund=true')).toMatchObject({ total: 1, orders: [{ channelOrderId: 'T-OLD' }] })
  })
  it('🔴 "neither Prime nor business" holds for every channel, also where nobody says it', async () => {
    await inside(async () => { for (const [id, mark] of [['amz-plain', { IsBusinessOrder: false }], ['amz-company', { IsBusinessOrder: true }], ['amz-silent', { Other: 1 }]] as const) await db().order.create({ data: { id, channel: 'AMAZON', channelOrderId: id, marketplace: 'IT', status: 'SHIPPED', totalPrice: '1', customerName: 'x', customerEmail: 'x@example.test', shippingAddress: {}, purchaseDate: new Date('2026-11-01'), amazonMetadata: mark } as never }) })
    expect(await numbers('orderType=STANDARD')).toEqual(['T-NEXT', 'T-EVE', 'T-MORNING', 'amz-silent', 'amz-plain'])
    expect(await numbers('orderType=BUSINESS')).toEqual(['amz-company'])
    await inside(() => db().order.deleteMany({ where: { id: { startsWith: 'amz-' } } }))
  })
  it('by buyer means by name', async () => { expect(await numbers('sortBy=customer&sortDir=asc')).toEqual(['T-MORNING', 'T-OLD', 'T-NEXT', 'T-EVE']) })
  it.each([['the number', 'T-EVE', 'T-EVE'], ['the buyer', 'mara', 'T-NEXT'], ['a SKU', 'sku-t-mor', 'T-MORNING'], ['the title of a product', 'giacca', 'T-OLD'], ['a tracking number', 'parcel123', 'T-OLD'], ['a return', 'rma-t-mor', 'T-MORNING']])('finds an order by %s', async (_name, q, found) => {
    expect(await numbers(`search=${encodeURIComponent(q)}`)).toEqual([found])
  })
  it('a percent sign is a sign, not "anything"', async () => { expect(await numbers('search=%25')).toEqual([]) })
})

describe('"Mark shipped"', () => {
  const mark = async (orderIds: string[]) => (await app.inject({ method: 'POST', url: '/api/orders/bulk-mark-shipped', payload: { orderIds } })).json()
  it('🔴 works for an order that is to ship, and says of every other one why nothing happened', async () => {
    const answer = await mark(['t-eve', 't-gone', 't-morning', 'nobody'])
    expect(answer).toMatchObject({ updated: 1, shipped: 1 })
    expect(answer.refused).toEqual([
      { orderId: 't-gone', reason: 'This order is cancelled.' }, { orderId: 't-morning', reason: 'This order has left already.' }, { orderId: 'nobody', reason: 'This order is not here.' },
    ])
    expect(await inside(() => db().shipment.count({ where: { orderId: 't-eve', status: 'SHIPPED' } }))).toBe(1)
  })
  it('🔴 never makes a second parcel: on hold, not paid, or part of it left outside Nexus is refused, and nothing is written', async () => {
    const cases = { ON_HOLD: 'This order is on hold.', AWAITING_PAYMENT: 'This order is not paid yet.', PARTIALLY_SHIPPED: 'Part of this order has left, and Nexus has no parcel of the rest. Open the order.' }
    await inside(async () => { for (const status of Object.keys(cases)) await db().order.create({ data: { id: `m-${status}`, channel: 'EBAY', channelOrderId: `m-${status}`, status, totalPrice: '1', customerName: 'x', customerEmail: 'x@example.test', shippingAddress: {}, purchaseDate: new Date('2026-10-01') } as never }) })
    const answer = await mark(Object.keys(cases).map((status) => `m-${status}`))
    expect(answer).toMatchObject({ updated: 0, shipped: 0 })
    expect(answer.refused).toEqual(Object.entries(cases).map(([status, reason]) => ({ orderId: `m-${status}`, reason })))
    expect(await inside(() => db().shipment.count({ where: { orderId: { startsWith: 'm-' } } }))).toBe(0)
    await inside(() => db().order.deleteMany({ where: { id: { startsWith: 'm-' } } }))
  })
})
