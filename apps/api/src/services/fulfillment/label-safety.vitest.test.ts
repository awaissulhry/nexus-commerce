/**
 * What a label must never do, on real SQL (PGlite with the production schema and the rules of live): be bought for an order that
 * nobody paid without a question, for an order that is over, for other goods than the packer has in the hand, or for a parcel that
 * somebody holds or splits in the same seconds. Found by hand on 24 December 2026; the carrier is a stand-in, nothing is sent.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

// Real SQL and many modules at the first call: a busy machine needs more than ten seconds.
vi.setConfig({ testTimeout: 60_000 })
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
/** `gate`: the carrier answers only when it opens, as a slow one does. `asked`: what it was asked for. `answer`: what it says to a void. */
const carrier = vi.hoisted(() => ({ parcels: [] as any[], asked: [] as any[], gate: null as null | Promise<void>, made: 0, voids: [] as number[], answer: { ok: true, status: 'cancelled' } as any }))
vi.mock('../sendcloud/index.js', () => ({
  SendcloudError: class extends Error {}, resolveCredentials: async () => ({ publicKey: 'test', privateKey: 'test' }), resolveServiceMap: async () => null, getSendcloudMode: () => ({ dryRun: true, env: 'test' }),
  listShippingMethods: async (_credentials: unknown, want: any) => {
    carrier.asked.push(want)
    return [{ id: 1, name: 'Small 0-2 kg', carrier: 'brt', price: 4.5, min_weight: '0', max_weight: '2', countries: [{ iso_2: 'IT', price: 4.5 }] }, { id: 2, name: 'Big 2-10 kg', carrier: 'brt', price: 7.9, min_weight: '2', max_weight: '10', countries: [{ iso_2: 'IT', price: 7.9 }] }]
      .filter((m) => want.weightKg > Number(m.min_weight) && want.weightKg <= Number(m.max_weight))
  },
  findParcelsByReference: async () => [], voidParcel: async (_credentials: unknown, id: number) => { carrier.voids.push(id); if (carrier.answer instanceof Error) throw carrier.answer; return carrier.answer },
  createParcel: async (_credentials: unknown, input: any) => {
    carrier.parcels.push(input)
    if (carrier.gate) await carrier.gate
    const n = 9000 + ++carrier.made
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
  // One owner, for what is told in the bell.
  const q = (sql: string, values: unknown[] = []) => database.db.query(sql, values)
  await q(`INSERT INTO "UserProfile" (id, email, "displayName", status, "updatedAt") VALUES ('safe-owner', 'owner@example.test', 'Prova Owner', 'active', CURRENT_TIMESTAMP)`)
  await q(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, 'Test business', 'active', 'safe-owner', 'label-safety', CURRENT_TIMESTAMP) ON CONFLICT (id) DO NOTHING`, [LEGACY_WORKSPACE_ID])
  await q(`INSERT INTO "Role" (id, key, name, permissions, "updatedAt") VALUES ('safe-role', 'OWNER', 'Owner', ARRAY[]::text[], CURRENT_TIMESTAMP) ON CONFLICT (key) DO NOTHING`)
  await q(`INSERT INTO "WorkspaceMembership" (id, "workspaceId", "userId", status, "updatedAt") VALUES ('safe-member', $1, 'safe-owner', 'active', CURRENT_TIMESTAMP)`, [LEGACY_WORKSPACE_ID])
  await q(`INSERT INTO "WorkspaceMemberRole" ("membershipId", "roleId") SELECT 'safe-member', id FROM "Role" WHERE key = 'OWNER'`)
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
beforeEach(() => { carrier.gate = null; carrier.parcels.length = 0; carrier.asked.length = 0; carrier.voids.length = 0; carrier.answer = { ok: true, status: 'cancelled' } })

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
  }, 60_000)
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
  it('🔴 a number typed into an old window does not take the place of a newer one', async () => {
    const { setManualTrackingNumber } = await service()
    const { parcel } = await order({}, { carrierCode: 'MANUAL' })
    expect(await inside(() => setManualTrackingNumber(parcel, { ...options, seen: null }))).toMatchObject({ status: 200 })
    // The second window still shows no number.
    expect(await inside(() => setManualTrackingNumber(parcel, { ...options, trackingNumber: 'TEST-LATER-2', seen: null }))).toMatchObject({ status: 409, body: { code: 'TRACKING_CHANGED', error: expect.stringContaining('TEST-LATER-1') } })
    expect((await parcelNow(parcel)).trackingNumber).toBe('TEST-LATER-1')
    // The same number once more is no fault, and who sees the first one may change it.
    expect(await inside(() => setManualTrackingNumber(parcel, { ...options, seen: null }))).toMatchObject({ status: 200 })
    expect(await inside(() => setManualTrackingNumber(parcel, { ...options, trackingNumber: 'TEST-LATER-3', seen: 'TEST-LATER-1' }))).toMatchObject({ status: 200, body: { trackingNumber: 'TEST-LATER-3' } })
    // The link of the buyer goes with the number, and with the carrier; a link that a person typed stays.
    expect((await parcelNow(parcel)).trackingUrl).toMatch(/brt\.it.*TEST-LATER-3$/)
    await inside(() => setManualTrackingNumber(parcel, { trackingNumber: 'TEST-LATER-3', carrier: 'GLS' })); expect((await parcelNow(parcel)).trackingUrl).toMatch(/gls.*TEST-LATER-3/i)
    await inside(() => setManualTrackingNumber(parcel, { ...options, trackingNumber: 'TEST-LATER-3', trackingUrl: 'https://follow.example.test/mine' }))
    // A page from before says nothing: it saves as it did.
    expect(await inside(() => setManualTrackingNumber(parcel, { ...options, trackingNumber: 'TEST-LATER-4' }))).toMatchObject({ status: 200, body: { trackingNumber: 'TEST-LATER-4', trackingUrl: 'https://follow.example.test/mine' } })
  })
  it('"I use my own courier" (06-20): the parcel takes a typed number, and no price of another carrier stays on it', async () => {
    const { setShipmentService, setManualTrackingNumber } = await service()
    const { parcel } = await order({}, { serviceName: 'Small 0-2 kg', serviceCode: '1' })
    expect(await inside(() => setShipmentService(parcel, { carrierCode: 'MANUAL' }, log))).toMatchObject({ status: 200, body: { carrierCode: 'MANUAL', serviceName: null } })
    expect(await inside(() => setManualTrackingNumber(parcel, options))).toMatchObject({ status: 200, body: { trackingNumber: 'TEST-LATER-1', status: 'DRAFT' } })
  })
})

const LABEL = { status: 'LABEL_PRINTED', labelPrintedAt: new Date(), labelUrl: 'https://label.example.test/1.pdf', costCents: 640, currencyCode: 'EUR' }
const notices = (type: string, orderId: string) => inside(() => db().notification.findMany({ where: { type, entityId: orderId }, select: { title: true, body: true, href: true } })) as Promise<any[]>
const exceptions = async () => { const { shipmentsTab } = await import('./shipment-read.service.js'); return (await inside(() => shipmentsTab({ pageSize: 200 }, 'exceptions')) as any).items as any[] }

describe('the channel cancels an order whose label is printed (06-5)', () => {
  const cancel = async (id: string) => { const { handleOrderCancelled } = await import('../order-cancellation/index.js'); return inside(() => handleOrderCancelled(id)) }
  it('the carrier takes the label back: the parcel is cancelled and nobody is asked for anything', async () => {
    const { id, parcel } = await order({}, { ...LABEL, sendcloudParcelId: '501', carrierShipmentId: '501' })
    expect(await cancel(id)).toMatchObject({ parcelsVoided: 1, shipmentsCancelled: 1, labelsPaid: [] })
    expect(carrier.voids).toEqual([501])
    expect(await parcelNow(parcel)).toMatchObject({ status: 'CANCELLED', heldReason: null })
    expect((await exceptions()).map((row) => row.id)).not.toContain(parcel)
  })
  it('the carrier says no: the parcel does not leave, its label is told as paid, stands under Exceptions and can be voided there', async () => {
    const { id, parcel } = await order({}, { ...LABEL, sendcloudParcelId: '502', carrierShipmentId: '502' })
    carrier.answer = { ok: false, reason: 'The parcel is with the driver', httpStatus: 400 }
    expect(await cancel(id)).toMatchObject({ parcelsVoided: 0, parcelsVoidFailed: 1, labelsPaid: [{ shipmentId: parcel, carrier: 'SENDCLOUD', costCents: 640 }] })
    expect(await parcelNow(parcel)).toMatchObject({ status: 'CANCELLED', sendcloudParcelId: '502' })
    expect((await exceptions()).find((row) => row.id === parcel)).toMatchObject({ exceptionReason: 'LABEL_STILL_PAID', heldReason: expect.stringContaining('The parcel is with the driver') })
    expect(await notices('order-cancelled-label-paid', id)).toMatchObject([{ title: expect.stringContaining('do not send its parcel') }])
    // The same message of the channel again: nobody is told twice, and the carrier is not asked twice.
    await cancel(id)
    expect(await notices('order-cancelled-label-paid', id)).toHaveLength(1)
    expect(carrier.voids).toEqual([502])
    carrier.answer = { ok: true, status: 'cancelled' }
    const { voidShipmentLabel } = await service()
    expect(await inside(() => voidShipmentLabel(parcel, log, { userId: 'packer' }))).toMatchObject({ status: 200, body: { status: 'CANCELLED', sendcloudParcelId: null, labelUrl: null, heldReason: null } })
    expect((await exceptions()).map((row) => row.id)).not.toContain(parcel)
  })
  it('a label of Amazon Buy Shipping without its number at Amazon is told too: until now nobody asked for it', async () => {
    const { id, parcel } = await order({ channel: 'AMAZON' }, { ...LABEL, carrierCode: 'AMAZON_BUY_SHIPPING' })
    expect(await cancel(id)).toMatchObject({ labelsPaid: [{ shipmentId: parcel, carrier: 'AMAZON_BUY_SHIPPING', why: expect.stringContaining('Seller Central') }] })
    expect((await parcelNow(parcel)).status).toBe('CANCELLED')
  })
  it('a parcel that left keeps its state and its number', async () => {
    const { id, parcel } = await order({ status: 'SHIPPED', shippedAt: new Date() }, { ...LABEL, status: 'IN_TRANSIT', shippedAt: new Date(), trackingNumber: 'TEST-GONE', sendcloudParcelId: '504' })
    expect(await cancel(id)).toMatchObject({ shipmentsCancelled: 0, labelsPaid: [] })
    expect(await parcelNow(parcel)).toMatchObject({ status: 'IN_TRANSIT', trackingNumber: 'TEST-GONE' })
    expect(carrier.voids).toEqual([])
  })
  it('the cancel arrives while the label is being bought: the label is recorded and told as paid', async () => {
    const { id, parcel } = await order({}, {})
    let open = () => {}
    carrier.gate = new Promise<void>((resolve) => { open = resolve })
    const buying = label(parcel)
    await vi.waitFor(() => expect(carrier.parcels).toHaveLength(1), { timeout: 20_000 })
    await cancel(id)
    open()
    await buying
    expect(await parcelNow(parcel)).toMatchObject({ status: 'CANCELLED', heldReason: expect.stringContaining('the label is still paid'), labelAttemptId: null })
    expect((await exceptions()).map((row) => row.id)).toContain(parcel)
  }, 60_000)
})

describe('the buyer changes the address after the label is printed (06-6)', () => {
  const OLD = { address1: 'Via Prova 1', city: 'Roma', zip: '00100', country_code: 'IT', name: 'Prova Uno' }
  const update = async (id: string, address: Record<string, unknown>) => { const { handleOrderUpdate } = await import('../../routes/shopify-webhooks.js'); return inside(() => handleOrderUpdate({ id: `TEST-${id}`, name: '#1001', total_price: '60.00', currency: 'EUR', financial_status: 'paid', shipping_address: address } as never)) }
  it('the parcel stands under Exceptions, the owners hear it, and a void clears it', async () => {
    const { id, parcel } = await order({}, { ...LABEL, sendcloudParcelId: '601', carrierShipmentId: '601' })
    await update(id, { ...OLD, address1: ' via  prova 1 ', phone: '+39 000' })
    expect((await parcelNow(parcel)).heldReason).toBeNull()
    await update(id, { ...OLD, address1: 'Via Nuova 22', city: 'Milano', zip: '20100' })
    expect((await exceptions()).find((row) => row.id === parcel)).toMatchObject({ exceptionReason: 'LABEL_OUTDATED' })
    const told = await notices('order-address-after-label', id)
    expect(told).toHaveLength(1)
    expect(JSON.stringify(told)).not.toMatch(/Nuova|Milano|Prova/)
    const { voidShipmentLabel } = await service()
    expect(await inside(() => voidShipmentLabel(parcel, log, { userId: 'packer' }))).toMatchObject({ status: 200, body: { status: 'DRAFT', heldReason: null } })
    expect((await exceptions()).map((row) => row.id)).not.toContain(parcel)
  }, 60_000)
  it('"The label is right" takes the line away, once', async () => {
    const { id, parcel } = await order({}, { ...LABEL, sendcloudParcelId: '602' })
    await update(id, { ...OLD, name: 'Prova Due' })
    const { confirmLabelAddress } = await service()
    expect(await inside(() => confirmLabelAddress(parcel, { found: 'right', userId: 'packer' }))).toMatchObject({ status: 200 })
    expect((await parcelNow(parcel)).heldReason).toBeNull()
    expect(await inside(() => confirmLabelAddress(parcel, { found: 'right', userId: 'packer' }))).toMatchObject({ status: 409, body: { code: 'NO_NEW_ADDRESS' } })
  }, 60_000)
  it('a parcel without a label reads the new address by itself, and a purchase that read the old one is refused', async () => {
    const { id, parcel } = await order({}, {})
    const { claimLabelAttempt } = await import('./label-attempt.js')
    const seen = (await parcelNow(parcel)).version
    await update(id, { ...OLD, address1: 'Via Nuova 22' })
    expect(await inside(() => claimLabelAttempt(parcel, 'SENDCLOUD', undefined, seen))).toMatchObject({ ok: false })
    expect(await notices('order-address-after-label', id)).toHaveLength(0)
    expect(await label(parcel)).toMatchObject({ status: 200 })
    expect(JSON.stringify(carrier.parcels[0])).toContain('Via Nuova')
  }, 60_000)
})

const priceOf = async (id: string, grams?: number) => { const { shipmentRatesBulk } = await import('./shipment-read.service.js'); return ((await inside(() => shipmentRatesBulk([id], () => {}, grams))) as any).body.results[0] }
describe('the price is asked for the weight that is bought (06-12)', () => {
  it('a heavy parcel that nobody weighed gets the price of its products, and is sold at that price', async () => {
    const { parcel } = await order({}, {}, 4) // 4 × 0.9 kg
    const rate = await priceOf(parcel)
    expect(rate).toMatchObject({ priceEur: 7.9, serviceName: 'Big 2-10 kg' })
    expect(await label(parcel, { source: rate.source, carrier: rate.carrier, serviceName: rate.serviceName, priceCents: 790, currencyCode: 'EUR' })).toMatchObject({ status: 200 })
    expect(new Set(carrier.asked.map((want) => want.weightKg))).toEqual(new Set([3.6]))
  })
  it('the pack station asks for the weight on the scale before it is saved', async () => {
    const { parcel } = await order({}, {})
    expect(await priceOf(parcel)).toMatchObject({ priceEur: 4.5 })
    expect(await priceOf(parcel, 2700)).toMatchObject({ priceEur: 7.9 })
  })
})

describe('while the label is being bought (06-13)', () => {
  it.each(['hold', 'hold from the queue', 'split', 'pack'])('%s waits, and the label is bought for the parcel as it was', async (act) => {
    const { id, parcel } = await order({}, {}, 2)
    const line = (await parcelNow(parcel)).items[0].id
    let open = () => {}
    carrier.gate = new Promise<void>((resolve) => { open = resolve })
    const buying = label(parcel)
    await vi.waitFor(() => expect(carrier.parcels).toHaveLength(1), { timeout: 20_000 })
    const { packShipment, splitShipment } = await import('./parcel-change.service.js')
    const { holdOrders } = await import('./ship-queue-actions.service.js')
    const { holdShipment } = await service()
    const answer: any = await inside(async () => act === 'hold' ? holdShipment(parcel, { reason: 'test' }, log) : act === 'split' ? splitShipment(parcel, { items: [{ shipmentItemId: line, quantity: 1 }] }) : act === 'pack' ? packShipment(parcel, { weightGrams: 5000 }, 'packer') : holdOrders({ orderIds: [id] }, 'packer'))
    if (act === 'hold from the queue') expect(answer.body).toMatchObject({ held: 0, skipped: [{ reason: 'REFUSED', detail: expect.stringContaining('being bought') }] })
    else expect(answer).toMatchObject({ status: 409, body: { error: expect.stringContaining('being bought') } })
    open()
    expect(await buying).toMatchObject({ status: 200 })
    expect(await parcelNow(parcel)).toMatchObject({ status: 'LABEL_PRINTED', heldReason: null, items: [{ quantity: 2 }] })
  }, 60_000)
  it('a held parcel that has a label goes back to "Label printed", where it can be printed, voided and shipped', async () => {
    const { parcel } = await order({}, { ...LABEL, status: 'ON_HOLD', heldReason: 'test', sendcloudParcelId: '701' })
    const { releaseShipment } = await service()
    expect(await inside(() => releaseShipment(parcel, log))).toMatchObject({ status: 200, body: { status: 'LABEL_PRINTED', heldReason: null } })
  })
})

describe('a paid label that is not in Nexus (06-14)', () => {
  it('no release lets the next press buy a second one, until a person says that the first is void', async () => {
    const { id, parcel } = await order({}, { status: 'ON_HOLD', heldReason: 'Label bought at the carrier but not recorded: Sendcloud, tracking TEST-1. Void it at the carrier or record it before buying again.' })
    const { releaseOrders } = await import('./ship-queue-actions.service.js')
    const { releaseShipment } = await service()
    expect(await inside(() => releaseOrders({ orderIds: [id] }, 'packer'))).toMatchObject({ body: { released: 0, skipped: [{ reason: 'PAID_LABEL' }] } })
    expect(await inside(() => releaseShipment(parcel, log))).toMatchObject({ status: 409, body: { code: 'PAID_LABEL' } })
    expect((await parcelNow(parcel)).status).toBe('ON_HOLD')
    expect(await inside(() => releaseOrders({ orderIds: [id], labelSettled: true }, 'packer'))).toMatchObject({ body: { released: 1 } })
  })
})

describe('a parcel that leaves the EU (06-8, 06-23)', () => {
  it('no label with guessed customs data; with the data the customs office reads what it is, what it weighs and what paper it has', async () => {
    const swiss = { shippingAddress: { address1: 'Teststrasse 1', city: 'Zurich', zip: '8000', country_code: 'CH', name: 'Prova Uno' } }
    const { id, parcel } = await order(swiss, { carrierCode: 'SENDCLOUD' }, 2)
    const refused: any = await label(parcel)
    expect(refused).toMatchObject({ status: 409, body: { code: 'CUSTOMS_DATA', error: expect.stringContaining('Switzerland') } })
    expect(refused.body.gaps.map((gap: any) => gap.code)).toEqual(['HS_CODE_MISSING', 'WORDS_MISSING'])
    expect(carrier.parcels).toHaveLength(0)
    await inside(() => db().product.update({ where: { id: 'p-jacket' }, data: { hsCode: '6201400000', countryOfOrigin: 'PK', productType: 'JACKET' } }))
    expect(await label(parcel)).toMatchObject({ status: 200 })
    expect(carrier.parcels[0]).toMatchObject({ customs_shipment_type: 2, customs_invoice_nr: `TEST-${id}`, weight: '1.800', parcel_items: [{ description: 'Motorcycle jacket', weight: '0.900', hs_code: '6201400000', origin_country: 'PK', quantity: 2 }] })
  })
  it('inside the EU nothing is asked and no customs paper is named', async () => {
    const { parcel } = await order({}, {})
    expect(await label(parcel)).toMatchObject({ status: 200 })
    expect(carrier.parcels[0]).not.toHaveProperty('customs_shipment_type')
  })
})

describe('the rest of an order that waited for its stock (06-21)', () => {
  it('the owners hear it once when every missing piece is here, and nothing is released by itself', async () => {
    const { tellRestArrived } = await import('./rest-arrived.js')
    const { id, parcel } = await order({}, { status: 'SHIPPED', carrierCode: 'MANUAL', shippedAt: new Date() }, 3)
    await inside(() => db().shipmentItem.updateMany({ where: { shipmentId: parcel }, data: { quantity: 1 } }))
    await inside(() => db().shipment.create({ data: { id: `${id}-rest`, orderId: id, splitFromShipmentId: parcel, warehouseId: 'wh', carrierCode: 'SENDCLOUD', status: 'ON_HOLD', heldReason: 'Waiting for stock', heldAt: new Date(), items: { create: [{ orderItemId: `${id}-line`, sku: 'TEST-JACKET', productId: 'p-jacket', quantity: 2 }] } } }))
    const stock = (available: number) => inside(() => db().stockLevel.updateMany({ where: { productId: 'p-jacket' }, data: { quantity: available, available } }))
    await stock(0)
    try {
      await inside(() => tellRestArrived())
      expect(await notices('order-rest-in-stock', id)).toHaveLength(0)
    } finally { await stock(500) }
    await inside(() => tellRestArrived())
    await inside(() => tellRestArrived())
    expect(await notices('order-rest-in-stock', id)).toHaveLength(1)
    expect((await parcelNow(`${id}-rest`)).status).toBe('ON_HOLD')
  }, 60_000)
})

describe('small steps back', () => {
  it('"Undo" takes a picked mark away, and never from a packed parcel or one with a label (06-24)', async () => {
    const { moveShipment, BEFORE_LABEL_WHERE } = await import('./shipment-state.js')
    const undo = (id: string) => inside(() => moveShipment({ id, from: 'PICKED', to: 'READY_TO_PICK', where: BEFORE_LABEL_WHERE }))
    const picked = await order({}, { status: 'PICKED' }), packed = await order({}, { status: 'PACKED' }), labelled = await order({}, { ...LABEL, status: 'PICKED' })
    expect([await undo(picked.parcel), await undo(packed.parcel), await undo(labelled.parcel)].map((answer) => answer.ok)).toEqual([true, false, false])
  })
  it('the history names the person who printed and who shipped; a step of a job names nobody', async () => {
    const mine = await order({}, { status: 'PACKED' }), jobs = await order({}, { ...LABEL, status: 'LABEL_PRINTED' })
    const { markShipmentShipped } = await service()
    const as = (actorUserId: string | null) => <T>(work: () => Promise<T>) => withWorkspace({ ...business, actorUserId }, work)
    const { printShipmentLabel } = await service()
    expect(await as('safe-owner')(() => printShipmentLabel(mine.parcel, log))).toMatchObject({ status: 200 })
    expect(await as('safe-owner')(() => markShipmentShipped(mine.parcel, log))).toMatchObject({ status: 200 })
    expect(await as(null)(() => markShipmentShipped(jobs.parcel, log))).toMatchObject({ status: 200 })
    const who = async (entityId: string, action: string) => (await inside(() => db().auditLog.findFirst({ where: { entityId, action } })) as { userId: string | null } | null)?.userId
    await vi.waitFor(async () => { // the lines are written after the answer
      expect([await who(mine.parcel, 'print-label'), await who(mine.parcel, 'mark-shipped'), await who(jobs.parcel, 'mark-shipped')]).toEqual(['safe-owner', 'safe-owner', null])
    }, { timeout: 20_000 })
  }, 60_000)
  it('a closed day stays closed for the next person (06-19)', async () => {
    const { closeOutboundDay, outboundToday } = await import('./outbound-overview.service.js')
    expect((await inside(() => outboundToday())).closed).toBeNull()
    await inside(() => closeOutboundDay('safe-owner'))
    await inside(() => closeOutboundDay('somebody-else'))
    expect((await inside(() => outboundToday())).closed).toMatchObject({ by: 'Prova Owner', at: expect.any(String) })
  }, 60_000)
})

describe('cancelled on its channel, and Amazon still sends it for us (06-5, decided 25 December)', () => {
  it('Needs you says it with one button, and nobody else but a person cancels at Amazon', async () => {
    const { id } = await order({ status: 'CANCELLED', cancelledAt: new Date() })
    const row = await inside(() => db().mCFShipment.create({ data: { orderId: id, amazonFulfillmentOrderId: `MCF-${id}`, displayableOrderId: `TEST-${id}`, status: 'PROCESSING' } })) as { id: string }
    const { needsYou } = await import('../orders/needs-you.js')
    const viewer = { can: () => true, seesMoney: true } as never
    const mine = async () => (await inside(() => needsYou(viewer))).rows.find((one) => one.id === id)
    expect((await mine())?.need).toMatchObject({ kind: 'AMAZON_STILL_SHIPS', tone: 'danger', verbs: [{ id: 'cancel_amazon', about: row.id }] })
    await inside(() => db().mCFShipment.update({ where: { id: row.id }, data: { status: 'COMPLETE' } }))
    expect(await mine()).toBeUndefined()
  })
})
