/**
 * What a label must never do, on real SQL (PGlite with the production schema and the rules of live): be bought for an order that
 * nobody paid without a question, for an order that is over, for other goods than the packer has in the hand, or for a parcel that
 * somebody holds or splits in the same seconds. Found by hand on 24 December 2026; the carrier is a stand-in, nothing is sent.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: { connection: null },
  }
})
/** `gate`: the carrier answers only when it opens, as a slow one does. `asked`: what it was asked for. */
const carrier = vi.hoisted(() => ({ parcels: [] as any[], asked: [] as any[], gate: null as null | Promise<void> }))
vi.mock('../sendcloud/index.js', () => ({
  SendcloudError: class extends Error {}, resolveCredentials: async () => ({ publicKey: 'test', privateKey: 'test' }), resolveServiceMap: async () => null, getSendcloudMode: () => ({ dryRun: true, env: 'test' }),
  listShippingMethods: async (_credentials: unknown, want: any) => {
    carrier.asked.push(want)
    return [{ id: 1, name: 'Small 0-2 kg', carrier: 'brt', price: 4.5, min_weight: '0', max_weight: '2', countries: [{ iso_2: 'IT', price: 4.5 }] }, { id: 2, name: 'Big 2-10 kg', carrier: 'brt', price: 7.9, min_weight: '2', max_weight: '10', countries: [{ iso_2: 'IT', price: 7.9 }] }]
      .filter((m) => want.weightKg > Number(m.min_weight) && want.weightKg <= Number(m.max_weight))
  },
  findParcelsByReference: async () => [], voidParcel: async () => ({ ok: true, status: 'cancelled' }),
  createParcel: async (_credentials: unknown, input: any) => {
    carrier.parcels.push(input)
    if (carrier.gate) await carrier.gate
    const n = 9000 + carrier.parcels.length
    return { id: n, tracking_number: `TEST-${n}`, tracking_url: null, label: { normal_printer: [`https://label.example.test/${n}.pdf`] }, shipment: { name: 'Small 0-2 kg' }, status: { id: 1000 }, carrier: { code: 'brt' } }
  },
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const log = { warn() {}, error() {}, info() {} } as any
let n = 0
/** An order at the test shop with one line of jackets and, when `parcel` is given, its parcel. */
async function order(over: Record<string, unknown> = {}, parcel?: Record<string, unknown>, quantity = 1): Promise<{ id: string; parcel: string }> {
  const id = `safe-${++n}`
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
const service = () => import('./shipment.service.js')
const label = async (id: string, body?: unknown) => { const { printShipmentLabel } = await service(); return inside(() => printShipmentLabel(id, log, body)) }
const queue = async (tab: string) => { const { shipQueueTab } = await import('./shipment-read.service.js'); return inside(() => shipQueueTab({ pageSize: 200 }, tab as never)) as Promise<any> }
const pending = (gateway: string) => ({ status: 'PENDING', shopifyMetadata: { financial_status: 'pending', payment_gateway_names: [gateway] } })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { id: 'wh', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Prova 9', city: 'Roma', postalCode: '00100', country: 'IT' } })
    await db().stockLocation.create({ data: { id: 'shelf', type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Shelf', warehouseId: 'wh' } })
    for (const [id, sku] of [['p-jacket', 'TEST-JACKET'], ['p-glove', 'TEST-GLOVE']]) {
      await db().product.create({ data: { id, sku, name: `Test ${id}`, basePrice: '20.00', weightValue: 0.9, weightUnit: 'kg' } })
      await db().stockLevel.create({ data: { locationId: 'shelf', productId: id, quantity: 500, reserved: 0, available: 500 } })
    }
  })
}, 180_000)
afterAll(async () => { await database?.close() })
beforeEach(() => { carrier.gate = null; carrier.parcels.length = 0; carrier.asked.length = 0 })

describe('an order that is not paid yet (06-3)', () => {
  it('stands in a group of its own, never under Ready to ship; the badge does not count it', async () => {
    const paid = await order(), transfer = await order(pending('Bank Deposit')), door = await order(pending('Contrassegno'))
    const ebay = await order({ channel: 'EBAY', status: 'PENDING', ebayMetadata: { orderPaymentStatus: 'PENDING' } })
    const { shipQueueToShipCount, toShipWhere } = await import('./shipment-read.service.js')
    const [ready, unpaid] = [await queue('ready'), await queue('unpaid')]
    const ids = (answer: any) => answer.items.map((o: any) => o.id)
    expect(ids(ready)).toEqual(expect.arrayContaining([paid.id, door.id]))
    expect(ids(ready)).not.toContain(transfer.id)
    expect(ids(unpaid).sort()).toEqual([transfer.id, ebay.id].sort())
    expect(ready.items.find((o: any) => o.id === door.id).payment).toBe('ON_DELIVERY')
    expect(ready.items.find((o: any) => o.id === paid.id)).not.toHaveProperty('payment')
    expect(unpaid.items[0].payment).toBe('NOT_PAID')
    expect(unpaid.counts.tabs).toMatchObject({ unpaid: 2, ready: ready.total })
    expect(await inside(() => shipQueueToShipCount())).toBe(ready.total)
    expect(await inside(async () => db().order.count({ where: { AND: [await toShipWhere(new Date()), { id: transfer.id }] } }))).toBe(0)
  })
  it('a name of the business for "pay on delivery" counts from the moment it is written in Settings', async () => {
    const own = await order(pending('Paga al corriere'))
    expect((await queue('unpaid')).items.map((o: any) => o.id)).toContain(own.id)
    const row = await inside(() => db().accountSettings.create({ data: { payOnDeliveryNames: ['paga al corriere'] } }))
    try { expect((await queue('ready')).items.map((o: any) => o.id)).toContain(own.id) } finally { await inside(() => db().accountSettings.delete({ where: { id: (row as any).id } })) }
  })
  it('its label is bought after a yes, and never without it', async () => {
    const { parcel } = await order(pending('Bank Deposit'), {})
    expect(await label(parcel)).toMatchObject({ status: 409, body: { code: 'NOT_PAID' } })
    expect(carrier.parcels).toHaveLength(0)
    expect(await label(parcel, { notPaidOk: true })).toMatchObject({ status: 200 })
  })
  it('paid on delivery asks nothing', async () => {
    const { parcel } = await order(pending('Cash on Delivery (COD)'), {})
    expect(await label(parcel)).toMatchObject({ status: 200 })
  })
  it('the order window and All orders say "Not paid yet", and the view holds exactly these', async () => {
    const { id } = await order(pending('Bank Deposit'))
    const { allOrders } = await import('../orders/all-orders.js')
    const viewer = { can: () => true, seesMoney: true } as never
    const view = await inside(() => allOrders(viewer, { view: 'not_paid' }))
    expect(view.rows.find((row) => row.id === id)).toMatchObject({ state: 'NOT_PAID', stateWords: 'Not paid yet', payment: 'NOT_PAID' })
    expect(new Set(view.rows.map((row) => row.state))).toEqual(new Set(['NOT_PAID']))
    expect((await inside(() => allOrders(viewer, { view: 'to_ship' }))).rows.map((row) => row.id)).not.toContain(id)
  })
})

describe('an order that is over (06-15)', () => {
  it.each(['CANCELLED', 'REFUNDED'])('%s: no label is bought', async (status) => {
    const { parcel } = await order({ status }, {})
    expect(await label(parcel)).toMatchObject({ status: 409, body: { code: 'NO_LABEL_ORDER_OVER' } })
    expect(carrier.parcels).toHaveLength(0)
  })
})

describe('the goods change while the box is open (06-10)', () => {
  it('a pack step on an older parcel is refused, and nothing is written', async () => {
    const { packShipment } = await import('./parcel-change.service.js')
    const { parcel } = await order({}, {})
    const seen = (await parcelNow(parcel)).version
    await inside(async () => { await db().shipmentItem.updateMany({ where: { shipmentId: parcel }, data: { sku: 'TEST-GLOVE', productId: 'p-glove' } }); await db().shipment.update({ where: { id: parcel }, data: { version: { increment: 1 } } }) })
    expect(await inside(() => packShipment(parcel, { version: seen, weightGrams: 900 }, 'packer'))).toMatchObject({ status: 409, body: { code: 'PARCEL_CHANGED' } })
    expect((await parcelNow(parcel)).status).toBe('DRAFT')
    expect(await inside(() => packShipment(parcel, { version: seen + 1, weightGrams: 900 }, 'packer'))).toMatchObject({ status: 200, body: { status: 'PACKED' } })
  })
})

describe('a parcel that left without a tracking number (06-7)', () => {
  const options = { trackingNumber: 'TEST-LATER-1', carrier: 'BRT' }
  it('the number can be typed later, and goes to the channel once', async () => {
    const { setManualTrackingNumber } = await service()
    const { listMissingTrackingUploads } = await import('./tracking-upload-read.service.js')
    const { parcel } = await order({}, { carrierCode: 'MANUAL', status: 'SHIPPED', shippedAt: new Date() })
    const missing = async () => (await inside(() => listMissingTrackingUploads({}))).items.map((row: any) => row.shipmentId)
    expect(await missing()).toContain(parcel)
    const saved = await inside(() => setManualTrackingNumber(parcel, options))
    expect(saved).toMatchObject({ status: 200, body: { trackingNumber: 'TEST-LATER-1', status: 'SHIPPED', upload: { queued: true } } })
    expect(await inside(() => db().trackingMessageLog.findMany({ where: { shipmentId: parcel }, select: { channel: true, status: true, requestPayload: true } }))).toMatchObject([{ channel: 'SHOPIFY', status: 'PENDING', requestPayload: { trackingNumber: 'TEST-LATER-1' } }])
    expect(await missing()).not.toContain(parcel)
    // The message names a number now: a second one would tell the channel and the buyer two things.
    expect(await inside(() => setManualTrackingNumber(parcel, { ...options, trackingNumber: 'TEST-LATER-2' }))).toMatchObject({ status: 409, body: { code: 'TRACKING_ALREADY_QUEUED' } })
    expect((await parcelNow(parcel)).trackingNumber).toBe('TEST-LATER-1')
  })
  it('"I use my own courier" (06-20): the parcel takes a typed number, and no price of another carrier stays on it', async () => {
    const { setShipmentService, setManualTrackingNumber } = await service()
    const { parcel } = await order({}, { serviceName: 'Small 0-2 kg', serviceCode: '1' })
    expect(await inside(() => setShipmentService(parcel, { carrierCode: 'MANUAL' }, log))).toMatchObject({ status: 200, body: { carrierCode: 'MANUAL', serviceName: null } })
    expect(await inside(() => setManualTrackingNumber(parcel, options))).toMatchObject({ status: 200, body: { trackingNumber: 'TEST-LATER-1', status: 'DRAFT' } })
  })
})
