/**
 * "Let Amazon ship" sends an order to Amazon once (06-1, 06-2): two presses at the same moment, a press after an answer that got
 * lost, and an order that has its own parcel, is over or is not paid. Amazon is a stand-in that keeps what it got, as the real one
 * does: it takes a number once. PGlite has one connection; the race of two real connections is held by the same lock as the
 * parcels (shipment-create-race-postgres.vitest.test.ts).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: { connection: null },
  }
})
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const log = { warn() {}, error() {}, info() {} } as any
let n = 0
/** An order at the test shop with one line of jackets and, when `parcel` is given, its parcel. */
async function order(over: Record<string, unknown> = {}, parcel?: Record<string, unknown>, quantity = 1): Promise<{ id: string; parcel: string }> {
  const id = `mcf-${++n}`
  await inside(async () => {
    await db().order.create({ data: {
      id, channel: 'SHOPIFY', channelOrderId: `TEST-${id}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '60.00', customerName: 'Prova Uno', customerEmail: 'prova@example.test', purchaseDate: new Date(), shipByDate: new Date(Date.now() + 86_400_000),
      shippingAddress: { address1: 'Via Prova 1', city: 'Roma', zip: '00100', country_code: 'IT', name: 'Prova Uno' }, items: { create: [{ id: `${id}-line`, sku: 'TEST-JACKET', productId: 'p-jacket', quantity, price: '20.00' }] }, ...over,
    } })
    if (parcel) await db().shipment.create({ data: { id: `${id}-parcel`, orderId: id, warehouseId: 'wh', carrierCode: 'SENDCLOUD', status: 'DRAFT', items: { create: [{ orderItemId: `${id}-line`, sku: 'TEST-JACKET', productId: 'p-jacket', quantity }] }, ...parcel } })
  })
  return { id, parcel: `${id}-parcel` }
}
const parcelNow = (id: string) => inside(() => db().shipment.findUnique({ where: { id }, include: { items: true } })) as Promise<any>
const parcel = { status: 'LABEL_PRINTED', labelUrl: 'https://label.example.test/1.pdf', sendcloudParcelId: '1', trackingNumber: 'TEST-1', labelPrintedAt: new Date() }
const mcf = () => import('./amazon-mcf.service.js')
const rows = (orderId: string) => inside(() => db().mCFShipment.findMany({ where: { orderId } })) as Promise<any[]>
const held = (orderId: string) => inside(() => db().stockReservation.count({ where: { orderId, releasedAt: null, consumedAt: null } })) as Promise<number>
const older = (orderId: string, minutes: number) => inside(() => db().mCFShipment.updateMany({ where: { orderId }, data: { requestedAt: new Date(Date.now() - minutes * 60_000) } }))

/** Amazon: what it has, and how it answers. `lose`: it takes the order and the answer never comes. `drop`: the order never comes. */
function amazon(way: { lose?: boolean; drop?: boolean; no?: string } = {}) {
  const has = new Map<string, any>(), asked: string[] = []
  const adapter = {
    createFulfillmentOrder: async (args: any) => {
      asked.push(args.sellerFulfillmentOrderId)
      await new Promise((done) => setTimeout(done, 40))
      if (way.no) throw new Error(way.no)
      if (way.drop) { way.drop = false; throw new Error('connect ETIMEDOUT') }
      if (has.has(args.sellerFulfillmentOrderId)) throw new Error('HTTP 400 — sellerFulfillmentOrderId is used already')
      has.set(args.sellerFulfillmentOrderId, args)
      if (way.lose) { way.lose = false; throw new Error('socket hang up') }
      return { amazonFulfillmentOrderId: args.sellerFulfillmentOrderId, raw: {} }
    },
    getFulfillmentOrder: async (id: string) => { if (!has.has(id)) throw new Error('HTTP 404 — not found'); return { status: 'RECEIVED', raw: {} } },
    cancelFulfillmentOrder: async () => ({ raw: {} }),
  }
  return { adapter: adapter as any, has, asked }
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { id: 'wh', code: 'TEST-WH', name: 'Test warehouse', isDefault: true } })
    await db().stockLocation.create({ data: { id: 'shelf', type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Shelf', warehouseId: 'wh' } })
    await db().stockLocation.create({ data: { id: 'fba', type: 'AMAZON_FBA', code: 'AMAZON-EU-FBA', name: 'FBA' } })
    await db().product.create({ data: { id: 'p-jacket', sku: 'TEST-JACKET', name: 'Test jacket', basePrice: '20.00' } })
    for (const locationId of ['shelf', 'fba']) await db().stockLevel.create({ data: { locationId, productId: 'p-jacket', quantity: 500, reserved: 0, available: 500 } })
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('one order goes to Amazon once', () => {
  it('two presses at the same moment: Amazon gets one order', async () => {
    const { createMCFShipment } = await mcf()
    const { id } = await order(), a = amazon()
    const presses = await Promise.allSettled([1, 2].map(() => inside(() => createMCFShipment(a.adapter, { orderId: id }))))
    expect(a.asked).toHaveLength(1)
    expect(await rows(id)).toMatchObject([{ status: 'NEW' }])
    expect(presses.some((p) => p.status === 'fulfilled')).toBe(true)
  })
  it('the answer got lost: the next press finds the order at Amazon and sends nothing', async () => {
    const { createMCFShipment } = await mcf()
    const { id } = await order(), a = amazon({ lose: true })
    await expect(inside(() => createMCFShipment(a.adapter, { orderId: id }))).rejects.toThrow(/Amazon did not answer/)
    // Nobody else sends it meanwhile: no parcel of our own is made, and the goods stay kept.
    const { createShipmentForOrder } = await import('./fulfillment/shipment.service.js')
    expect(await inside(() => createShipmentForOrder({ orderId: id }, { warn() {}, error() {}, info() {} } as any))).toMatchObject({ status: 400, body: { code: 'AMAZON_FULFILLED' } })
    expect(await held(id)).toBe(1)
    expect(await inside(() => createMCFShipment(a.adapter, { orderId: id }))).toMatchObject({ status: 'NEW' })
    expect(a.has.size).toBe(1)
    expect(a.asked).toHaveLength(1)
    expect(await inside(() => db().order.findUnique({ where: { id }, select: { fulfillmentMethod: true } }))).toEqual({ fulfillmentMethod: 'MCF' })
  })
  it('the order never came to Amazon: the next press sends it with the same number', async () => {
    const { createMCFShipment } = await mcf()
    const { id } = await order(), a = amazon({ drop: true })
    await expect(inside(() => createMCFShipment(a.adapter, { orderId: id }))).rejects.toThrow(/Amazon did not answer/)
    await inside(() => createMCFShipment(a.adapter, { orderId: id }))
    expect(new Set(a.asked).size).toBe(1)
    expect(a.asked).toHaveLength(2)
    expect(await rows(id)).toHaveLength(1)
  })
  it('nobody presses again: the status job finds it, or gives the order back when Amazon never got it', async () => {
    const { createMCFShipment, syncMCFStatus } = await mcf()
    const there = await order(), a = amazon({ lose: true })
    await inside(() => createMCFShipment(a.adapter, { orderId: there.id })).catch(() => {})
    await inside(async () => syncMCFStatus(a.adapter, (await rows(there.id))[0].amazonFulfillmentOrderId))
    expect(await rows(there.id)).toMatchObject([{ status: 'RECEIVED' }])
    const gone = await order(), b = amazon({ drop: true })
    await inside(() => createMCFShipment(b.adapter, { orderId: gone.id })).catch(() => {})
    const number = (await rows(gone.id))[0].amazonFulfillmentOrderId
    await expect(inside(() => syncMCFStatus(b.adapter, number))).rejects.toThrow(/404/)
    await older(gone.id, 11)
    expect(await inside(() => syncMCFStatus(b.adapter, number))).toMatchObject({ status: 'NOT_SENT' })
    expect(await rows(gone.id)).toHaveLength(0)
    expect(await held(gone.id)).toBe(0)
  })
  it('while the first press still waits for its answer, a second one sends nothing', async () => {
    const { createMCFShipment, MCF_SENDING } = await mcf()
    const { id } = await order(), a = amazon()
    await inside(() => db().mCFShipment.create({ data: { orderId: id, amazonFulfillmentOrderId: `MCF-${id}-1`, status: MCF_SENDING } }))
    await expect(inside(() => createMCFShipment(a.adapter, { orderId: id }))).rejects.toThrow(/right now/)
    expect(a.asked).toHaveLength(0)
  })
  it('Amazon says no: nothing stays behind, and the press can be made again', async () => {
    const { createMCFShipment } = await mcf()
    const { id } = await order(), a = amazon({ no: 'HTTP 400 — the address is not complete' })
    await expect(inside(() => createMCFShipment(a.adapter, { orderId: id }))).rejects.toThrow(/address/)
    expect(await rows(id)).toHaveLength(0)
    expect(await held(id)).toBe(0)
  })
})

describe('Amazon is not asked for', () => {
  it.each(['CANCELLED', 'REFUNDED', 'SHIPPED', 'DELIVERED', 'RETURNED'])('an order that is %s', async (status) => {
    const { createMCFShipment } = await mcf()
    const { id } = await order({ status }), a = amazon()
    await expect(inside(() => createMCFShipment(a.adapter, { orderId: id }))).rejects.toThrow(/Amazon does not send it/)
    expect(a.asked).toHaveLength(0)
  })
  it('an order with its own parcel, with or without a label', async () => {
    const { createMCFShipment } = await mcf()
    for (const own of [parcel, {}]) {
      const { id } = await order({}, own), a = amazon()
      await expect(inside(() => createMCFShipment(a.adapter, { orderId: id }))).rejects.toThrow(/parcel of your own/)
      expect(a.asked).toHaveLength(0)
      expect(await held(id)).toBe(0)
    }
  })
  it('an order that is not paid yet, until a person says that it goes', async () => {
    const { createMCFShipment } = await mcf()
    const { id } = await order({ status: 'PENDING', shopifyMetadata: { financial_status: 'pending', payment_gateway_names: ['Bank Deposit'] } }), a = amazon()
    await expect(inside(() => createMCFShipment(a.adapter, { orderId: id }))).rejects.toThrow(/not paid yet/)
    expect(await inside(() => createMCFShipment(a.adapter, { orderId: id, notPaidOk: true }))).toMatchObject({ status: 'NEW' })
  })
})
