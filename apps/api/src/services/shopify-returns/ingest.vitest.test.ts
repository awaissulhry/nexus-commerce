/**
 * Shopify returns come in before their refund (24 December 2026): asked, on the way, refused; once each; and the refund message of a
 * return Nexus knows is its money, not a second return. Also the label for the way back, and the carrier's scans. Real SQL; Shopify,
 * the carrier and the signature of its messages are test doubles.
 */
import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify from 'fastify'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { business, inside, noQueue, returnsShop } from '../../test-support/returns-app.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => noQueue(() => vi.fn()))
vi.mock('../connection-resolver.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), listActiveConnections: async () => [{ id: 'shop-1' }] }))
vi.mock('../credit-note.service.js', () => ({ assignCreditNoteNumber: vi.fn(async () => null) }))
const carrier = vi.hoisted(() => ({ parcels: [] as any[], voided: [] as number[], methods: [{ id: 7, name: 'Way back', carrier: 'brt', price: 6.9, minWeightKg: 0, maxWeightKg: 30 }, { id: 9, name: 'Way back fast', carrier: 'dhl', price: 9.4, minWeightKg: 0, maxWeightKg: 30 }], asked: [] as any[], voidAnswer: { ok: true, status: 'Cancelled' } as any }))
vi.mock('../sendcloud/index.js', () => ({
  findParcelsByReference: async () => [],
  SendcloudError: class extends Error {}, resolveCredentials: async () => ({ publicKey: 'a', privateKey: 'b' }), listShippingMethods: async (_c: unknown, f: unknown) => { carrier.asked.push(f); return carrier.methods },
  createParcel: async (_c: unknown, input: unknown) => { carrier.parcels.push(input); return { id: 4711, tracking_number: 'WAYBACK4711', label: { normal_printer: ['https://label.example.test/4711.pdf'] }, carrier: { code: 'brt' } } }, voidParcel: async (_c: unknown, id: number) => { carrier.voided.push(id); return carrier.voidAnswer },
}))

const { readShopifyReturns } = await import('./ingest.service.js')
const { handleRefundCreate } = await import('../../routes/shopify-webhooks.js')
const { generateReturnLabel, removeReturnLabel } = await import('../returns/return-label.service.js')
const quiet = { warn: () => undefined, error: () => undefined }
vi.setConfig({ testTimeout: 30_000 })

let shop: Awaited<ReturnType<typeof returnsShop>>
const line = (lineId: string, over: object = {}) => ({ id: 'gid://shopify/ReturnLineItem/1', quantity: 1, customerNote: 'Troppo piccolo', returnReasonDefinition: { handle: 'too-small', name: 'Too small' }, fulfillmentLineItem: { lineItem: { id: `gid://shopify/LineItem/${lineId}`, sku: 'TEST-SKU' } }, ...over })
const answer = (orderNumber: string, returns: object[]) => async () => ({ data: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: `gid://shopify/Order/${orderNumber}`, legacyResourceId: orderNumber, returns: { nodes: returns } }] } }, errors: [], cost: null }) as never
const read = (orderNumber: string, returns: object[]) => inside(() => readShopifyReturns({ read: async () => answer(orderNumber, returns) as never }))
const all = (orderId: string) => inside(() => shop.db.return.findMany({ where: { orderId }, include: { items: true, refunds: true } }))

beforeAll(async () => { database = await formulaDatabase(); shop = await returnsShop(database) }, 180_000)
afterAll(async () => { await database?.close() }, 60_000)
beforeEach(() => { carrier.parcels.length = 0; carrier.voided.length = 0; carrier.asked.length = 0; carrier.voidAnswer = { ok: true, status: 'Cancelled' } })

describe('the returns of our own shop come in', () => {
  it('🔴 a request is here the moment the buyer asks: once, with its line, its reason and the buyer\'s words', async () => {
    const order = await shop.order({ channel: 'SHOPIFY', channelOrderId: '7001', items: { create: [{ id: 'sl-1', sku: 'TEST-SKU', productId: 'test-product', quantity: 2, price: '50.00', externalLineItemId: '11' }] } })
    const asked = { id: 'gid://shopify/Return/501', name: '#7001-R1', status: 'REQUESTED', createdAt: '2026-12-20T10:00:00Z', returnLineItems: { nodes: [line('11')] } }
    expect(await read('7001', [asked])).toMatchObject({ read: 1, created: 1, failed: 0 })
    expect(await read('7001', [asked])).toMatchObject({ created: 0, updated: 0 })
    const [ret] = await all(order.id)
    expect(ret).toMatchObject({ status: 'REQUESTED', channelReturnId: '501', reason: 'too-small', buyerComment: 'Troppo piccolo', currencyCode: 'EUR', items: [{ orderItemId: 'sl-1', productId: 'test-product', quantity: 1 }] })
    expect(ret.requestedAt!.toISOString()).toBe('2026-12-20T10:00:00.000Z')
    // Agreed in Shopify's own pages.
    expect(await read('7001', [{ ...asked, status: 'OPEN' }])).toMatchObject({ updated: 1 })
    expect((await all(order.id))[0]).toMatchObject({ status: 'AUTHORIZED', authorizedAt: expect.any(Date) })

    // Then its money, sent in Shopify: it is the money of THIS return.
    const refund = { id: 9001, order_id: 7001, created_at: '2026-12-22T10:00:00Z', refund_line_items: [{ quantity: 1, restock_type: 'return', subtotal_set: { shop_money: { amount: '50.00', currency_code: 'EUR' } }, line_item: { id: 11, sku: 'TEST-SKU' } }], transactions: [{ kind: 'refund', status: 'success', amount: '50.00' }] }
    expect(await inside(() => handleRefundCreate(refund as never))).toEqual({ kind: 'duplicate', returnId: ret.id })
    const after = await all(order.id)
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ status: 'REFUNDED', refunds: [{ amountCents: 5000, channelStatus: 'POSTED' }] })
    expect(await inside(() => handleRefundCreate(refund as never))).toMatchObject({ kind: 'duplicate' })
    expect((await all(order.id))[0].refunds).toHaveLength(1)
  })
  it('🔴 closed in Shopify and nothing came: refused, unless a person has the goods here', async () => {
    const order = await shop.order({ channel: 'SHOPIFY', channelOrderId: '7002', items: { create: [{ id: 'sl-2', sku: 'TEST-SKU', productId: 'test-product', quantity: 2, price: '50.00', externalLineItemId: '12' }] } })
    const one = (id: string, status: string) => ({ id: `gid://shopify/Return/${id}`, status, createdAt: '2026-12-20T10:00:00Z', returnLineItems: { nodes: [line('12')] } })
    await read('7002', [one('601', 'OPEN'), one('602', 'OPEN')])
    const rows = await all(order.id)
    await inside(() => shop.db.return.update({ where: { id: rows.find((r) => r.channelReturnId === '602')!.id }, data: { status: 'RECEIVED', receivedAt: new Date() } }))
    await read('7002', [one('601', 'CANCELED'), one('602', 'CLOSED')])
    expect(new Map((await all(order.id)).map((r) => [r.channelReturnId, r.status]))).toEqual(new Map([['601', 'REJECTED'], ['602', 'RECEIVED']]))
  })
  it('an order Nexus does not know is counted, never guessed; an error of Shopify writes nothing', async () => {
    expect(await read('7999', [{ id: 'gid://shopify/Return/701', status: 'REQUESTED', returnLineItems: { nodes: [line('1')] } }])).toMatchObject({ created: 0, noOrder: 1 })
    expect(await inside(() => readShopifyReturns({ read: async () => (async () => ({ data: null, errors: [{ message: 'Field x does not exist' }], cost: null })) as never }))).toMatchObject({ failed: 1, created: 0 })
  })
})

describe('the label for the way back', () => {
  const openLabels = () => { process.env.NEXUS_ENABLE_SENDCLOUD_REAL = 'true' }
  afterAll(() => { delete process.env.NEXUS_ENABLE_SENDCLOUD_REAL; delete process.env.NEXUS_ENABLE_RETURN_LABELS })
  const asked = async () => shop.ret(await shop.order({ channel: 'SHOPIFY', shippingAddress: { name: 'Test Buyer', address1: 'Via Prova 12', city: 'Testville', zip: '00100', countryCode: 'DE' } }), { status: 'AUTHORIZED', receivedAt: null })
  it('🔴 a real label needs a yes that names its price (or the old line of the server), and without our address none is made', async () => {
    openLabels()
    const id = await asked()
    expect(await inside(() => generateReturnLabel(id, quiet))).toMatchObject({ status: 409, body: { code: 'PRICE_FIRST' } })
    process.env.NEXUS_ENABLE_RETURN_LABELS = 'true'
    expect(await inside(() => generateReturnLabel(id, quiet))).toMatchObject({ status: 409, body: { code: 'NO_RETURN_ADDRESS' } })
    expect(carrier.parcels).toEqual([])
  })
  it('🔴 the buyer sends, WE receive, with the cheapest method for returns; its price is kept', async () => {
    await inside(() => shop.db.returnSettings.create({ data: { addresses: [{ country: '*', name: 'Test warehouse', address: 'Via Magazzino 1', postalCode: '47921', city: 'Testtown', toCountry: 'IT' }, { country: 'DE', name: 'Test partner', address: 'Musterweg 2', postalCode: '34117', city: 'Kassel', toCountry: 'DE' }] } as never }))
    const id = await asked()
    expect(await inside(() => generateReturnLabel(id, quiet))).toMatchObject({ status: 200, body: { dryRun: false } })
    expect(carrier.parcels[0]).toMatchObject({ is_return: true, name: 'Test partner', address: 'Musterweg 2', country: 'DE', from_name: 'Test Buyer', from_address_1: 'Via Prova', from_house_number: '12', from_country: 'DE', shipment: { id: 7 } })
    expect(carrier.asked[0]).toMatchObject({ isReturn: true, toCountry: 'DE', fromCountry: 'DE' })
    expect(await shop.row(id)).toMatchObject({ returnLabelCarrier: 'BRT', labelCostCents: 690, returnTrackingNumber: 'WAYBACK4711', returnLabelIsTest: false })
    // Taken away: cancelled at the carrier first. Its no keeps the label.
    carrier.voidAnswer = { ok: false, reason: 'Already picked up', httpStatus: 400 }
    expect(await inside(() => removeReturnLabel(id, {}, { userId: null, ip: null }))).toMatchObject({ status: 409, body: { code: 'CARRIER_REFUSED' } })
    expect((await shop.row(id)).returnLabelUrl).not.toBeNull()
    carrier.voidAnswer = { ok: true, status: 'Cancelled' }
    expect(await inside(() => removeReturnLabel(id, {}, { userId: null, ip: null }))).toMatchObject({ status: 200, body: { cancelled: true } })
    expect(carrier.voided).toEqual([4711, 4711])
    expect(await shop.row(id)).toMatchObject({ returnLabelUrl: null, labelCostCents: null, sendcloudParcelId: null })
  })
  it('🔴 the scans of the carrier: on the way, the last one, and "delivered" is here but not seen', async () => {
    const id = await shop.ret(await shop.order({ channel: 'SHOPIFY' }), { status: 'AUTHORIZED', receivedAt: null, sendcloudParcelId: '888' })
    process.env.NEXUS_SENDCLOUD_WEBHOOK_SECRET = 'test-secret'
    const app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(business, done) })
    await app.register((await import('../../routes/sendcloud-webhooks.routes.js')).sendcloudWebhookRoutes)
    const scan = async (status: number, at: string) => {
      const payload = JSON.stringify({ action: 'parcel_status_changed', timestamp: Date.parse(at) / 1000, parcel: { id: 888, tracking_number: 'TR888', status: { id: status, message: 'x' } } })
      return (await app.inject({ method: 'POST', url: '/api/webhooks/sendcloud', payload, headers: { 'content-type': 'application/json', 'sendcloud-signature': createHmac('sha256', 'test-secret').update(payload).digest('hex') } })).statusCode
    }
    try {
      expect(await scan(3, '2026-12-20T10:00:00Z')).toBe(200)
      expect(await shop.row(id)).toMatchObject({ status: 'IN_TRANSIT', lastScanAt: new Date('2026-12-20T10:00:00Z'), receivedAt: null })
      expect(await scan(11, '2026-12-22T09:00:00Z')).toBe(200)
      expect(await shop.row(id)).toMatchObject({ status: 'RECEIVED', receivedAt: new Date('2026-12-22T09:00:00Z'), arrivalFrom: 'CARRIER', inspectedAt: null })
    } finally { delete process.env.NEXUS_SENDCLOUD_WEBHOOK_SECRET; await app.close() }
  })
})
