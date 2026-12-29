/**
 * After "Send size 43 in place of 42", everything around the order must still be right: what the channels read from us, the
 * papers, a return, and every later read of the order (Amazon, eBay, Etsy, Shopify). Real SQL (PGlite, production schema);
 * no channel is called. Invented orders only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
const amazon = vi.hoisted(() => ({ orders: [] as unknown[], items: [] as unknown[] }))
vi.mock('../../marketplaces/amazon.service.js', () => ({ AmazonService: class { isConfigured = async () => true; fetchOrders = async () => amazon.orders; fetchOrderItems = async () => amazon.items; fetchOrderById = async () => null } }))
vi.mock('../../../lib/amazon-sp-client.js', async (original) => ({ ...(await original<object>()), amazonAccount: async () => ({ id: 'acc-amazon' }), amazonSpClient: vi.fn() }))
const COMPANY = { name: 'Prova Srl', address: 'Via Prova 1', addressLine: 'Via Prova 1, Torino', vat: 'IT00000000000', companyName: 'Prova Srl', partitaIva: 'IT00000000000', codiceFiscale: '00000000000', email: 'x@example.test', phone: null, addressLines: ['Via Prova 1'], postalLines: ['Via Prova 1', '10100 Torino'], vatNumber: 'IT00000000000' }
vi.mock('../../business-identity.service.js', async (original) => ({ ...(await original<object>()), requireCompanyIdentity: async () => COMPANY, requireInvoiceIdentity: async () => COMPANY }))
import { amazonOrdersService } from '../../amazon-orders.service.js'
import { buildConfirmationInputForShipment } from '../../amazon-pushback/index.js'
import { ingestAmazonReturnRow } from '../../amazon-returns/ingest.service.js'
import { customsDeclarationHtml } from '../../customs-declaration.service.js'
import { ingestEbayOrder } from '../../ebay-order-writer.js'
import { buildFulfillmentInputForShipment } from '../../ebay-pushback/index.js'
import { ingestEbayReturn } from '../../ebay-returns/ingest.service.js'
import { writeEtsyReceipt } from '../../etsy/order-writer.js'
import { invoiceHtml, packingSlipHtml } from '../../fiscal-pdf.service.js'
import { reconcileOpenOrderReservations } from '../../reservation-reconcile.js'
import { findReturnOrder, resolveReturnLines } from '../../returns/resolve-return-lines.js'
import { shopifyParcelLines } from '../../../jobs/tracking-pushback.job.js'
import { handleOrderCreate, handleRefundCreate } from '../../../routes/shopify-webhooks.js'
import { changeSize, undoChange } from './change-size.service.js'
import { lineBySku } from './changes.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const stock = () => inside(async () => Object.fromEntries((await db().stockLevel.findMany({ include: { product: true } })).map((r: any) => [r.productId.slice(6), `${r.quantity}/${r.available}`]).sort()))
const kept = (id: string) => inside(async () => (await db().stockReservation.findMany({ where: { orderId: id, releasedAt: null, consumedAt: null }, include: { stockLevel: true } })).map((r: any) => `${r.stockLevel.productId.slice(6)}×${r.quantity}`).sort())
const orderOf = (number: string) => inside<any>(() => db().order.findFirstOrThrow({ where: { channelOrderId: number }, include: { items: { orderBy: { externalLineItemId: 'asc' } } } }))
const change = (order: any, to: string, way: 'HERE' | 'SHOP' = 'HERE') => inside(() => changeSize({ orderId: order.id, lineId: order.items[0].id, toProductId: `boots-${to}`, way }, null))
const FREE = { 42: '5/5', 43: '2/1' }

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { id: 'wh', code: 'IT-MAIN', name: 'Magazzino', isDefault: true } })
    await db().stockLocation.create({ data: { id: 'here', code: 'IT-MAIN', name: 'Magazzino', type: 'WAREHOUSE', isActive: true, warehouseId: 'wh' } })
    await db().product.create({ data: { id: 'boots', sku: 'boots', name: 'Stivale Prova', basePrice: '1', isParent: true } })
    for (const size of ['42', '43']) {
      await db().product.create({ data: { id: `boots-${size}`, sku: `BOOTS-${size}`, name: `Stivale ${size}`, basePrice: '1', hsCode: '640399', countryOfOrigin: 'IT', parentId: 'boots', variantAttributes: { Taglia: size } } })
      await db().stockLevel.create({ data: { productId: `boots-${size}`, locationId: 'here', quantity: 0, available: 0 } })
    }
    for (const [id, channelType] of [['acc-amazon', 'AMAZON'], ['acc-ebay', 'EBAY'], ['acc-etsy', 'ETSY'], ['acc-shop', 'SHOPIFY']]) await db().channelConnection.create({ data: { id, channelType, displayName: id, isActive: true, ...(id === 'acc-etsy' ? { identity: { extra: { shopId: '77' } } } : {}) } })
    await db().etsyReceiptIngest.create({ data: { connectionId: 'acc-etsy', activatedAt: new Date('2026-01-01T00:00:00Z') } })
  })
}, 120_000)
afterAll(async () => { delete process.env.NEXUS_ENABLE_CHANGE_SIZE; await database?.close() })
beforeEach(async () => {
  process.env.NEXUS_ENABLE_CHANGE_SIZE = 'true'
  await inside(async () => {
    await db().return.deleteMany({}); await db().stockReservation.deleteMany({}); await db().stockMovement.deleteMany({}); await db().shipment.deleteMany({}); await db().order.deleteMany({})
    for (const [size, n] of [['42', 5], ['43', 2]] as const) await db().stockLevel.updateMany({ where: { productId: `boots-${size}` }, data: { quantity: n, reserved: 0, available: n } })
  })
})

// ── The four channels, each read exactly as its own reader does it ──

const readAmazon = async (number = '404-1') => {
  amazon.orders = [{ AmazonOrderId: number, PurchaseDate: '2026-12-22T10:00:00Z', LastUpdateDate: '2026-12-22T10:00:00Z', OrderStatus: 'Unshipped', FulfillmentChannel: 'MFN', MarketplaceId: 'APJ6JRA9NG5V4', OrderTotal: { Amount: '200', CurrencyCode: 'EUR' } }]
  amazon.items = [{ OrderItemId: 'AMZ-1', SellerSKU: 'BOOTS-42', QuantityOrdered: 1, ItemPrice: { Amount: '100' } }, { OrderItemId: 'AMZ-2', SellerSKU: 'OTHER', QuantityOrdered: 1, ItemPrice: { Amount: '100' } }]
  await inside(() => amazonOrdersService.syncNewOrders(new Date('2026-12-22T00:00:00Z')))
  return orderOf(number)
}
const readEbay = async (over: Record<string, unknown> = {}) => {
  await inside(() => ingestEbayOrder({
    orderId: 'EB-1', creationDate: '2026-12-22T10:00:00.000Z', orderPaymentStatus: 'PAID', orderFulfillmentStatus: 'NOT_STARTED', buyer: { username: 'prova_buyer' }, pricingSummary: { total: { value: '100.00', currency: 'EUR' } },
    lineItems: [{ lineItemId: 'EB-L1', sku: 'BOOTS-42', title: 'Stivale', quantity: 1, lineItemCost: { value: '100.00', currency: 'EUR' } }], ...over,
  }, 'acc-ebay'))
  return orderOf('EB-1')
}
const readEtsy = async () => {
  await inside(() => writeEtsyReceipt({
    connectionId: 'acc-etsy', source: 'poll', locationId: 'here',
    receipt: {
      receiptId: '900', shopId: '77', sellerUserId: null, buyerUserId: null, etsyStatus: 'paid', etsyStatusRaw: 'Paid', subtotal: null, totalPrice: null, totalShipping: null, totalTax: null, totalVat: null, discount: null, giftWrap: null, checks: { linesMatchTotalPrice: null, shippedLines: 0, zeroQuantityLines: [] }, status: 'PROCESSING', isPaid: true, isShipped: false, createdAt: 1_798_000_000, updatedAt: 1_798_000_010, currencyCode: 'EUR', grandTotal: { decimal: '100.00', minor: 10_000, currencyCode: 'EUR' }, buyer: { name: 'Prova', email: null, userId: '7' }, shipments: [], refunds: [],
      shippingAddress: { name: 'Prova', firstLine: 'Via Prova 1', secondLine: null, city: 'Torino', state: null, zip: '10100', countryIso: 'IT', formatted: null },
      lines: [{ transactionId: '901', listingId: '1', sku: 'BOOTS-42', quantity: 1, unitPrice: { decimal: '100.00', minor: 10_000, currencyCode: 'EUR' }, paidAt: 1_798_000_000, shippedAt: null, expectedShipDate: null, title: 'Stivale' }],
    },
  } as never))
  return orderOf('900')
}
const shopifyOrder = (lines = [{ id: 501, sku: 'BOOTS-42', quantity: 1, price: '100.00' }]) => ({ id: 7001, financial_status: 'paid', fulfillment_status: null, created_at: '2026-12-22T10:00:00Z', total_price: '100.00', currency: 'EUR', email: 'marco@example.test', customer: { first_name: 'Marco', last_name: 'Prova' }, shipping_address: { name: 'Marco Prova', address1: 'Via Prova 1', city: 'Oslo', zip: '0150', country_code: 'NO' }, line_items: lines })
const readShopify = async (payload = shopifyOrder()) => { await inside(() => handleOrderCreate(payload as never, { connectionId: 'acc-shop' })); return orderOf('7001') }

// Four readers, the repair and the Undo on one database: on a full machine more than the usual 10 seconds. A test that was stopped
// still writes, and the next one counted its piece.
vi.setConfig({ testTimeout: 60_000 })

describe('🔴 a later read never brings the old size back, and never counts a piece twice', () => {
  it.each([['Amazon', readAmazon], ['eBay', readEbay], ['Etsy', readEtsy], ['Shopify', readShopify]] as Array<[string, () => Promise<any>]>)('%s: read, changed, read twice again, the hourly repair, Undo, read again', async (_name, read) => {
    const order = await read()
    expect(order.items[0], 'the order came in with its product').toMatchObject({ sku: 'BOOTS-42', productId: 'boots-42' })
    const before = await stock()
    expect(await change(order, '43')).toMatchObject({ ok: true })
    for (const again of [read, read, () => inside(() => reconcileOpenOrderReservations())]) await again()
    expect((await orderOf(order.channelOrderId)).items[0]).toMatchObject({ id: order.items[0].id, sku: 'BOOTS-43', productId: 'boots-43', orderedSku: 'BOOTS-42', quantity: 1 })
    expect([await kept(order.id), await stock()]).toEqual([['43×1'], FREE])
    const { id } = await inside<any>(() => db().orderLineChange.findFirstOrThrow({}))
    expect(await inside(() => undoChange({ orderId: order.id, changeId: id }, null))).toMatchObject({ ok: true })
    await read()
    expect((await orderOf(order.channelOrderId)).items[0]).toMatchObject({ sku: 'BOOTS-42', productId: 'boots-42', orderedSku: null })
    // eBay took the piece when the order came in; now it is held: free is the same, and it leaves once.
    expect((await stock())[42].split('/')[1]).toBe(before[42].split('/')[1])
    expect([await kept(order.id), (await stock())[43]]).toEqual([['42×1'], '2/2'])
  })
  it('eBay says that it shipped: the piece of 43 leaves once, also when eBay says it twice', async () => {
    const order = await readEbay()
    await change(order, '43')
    for (let i = 0; i < 2; i++) await readEbay({ orderFulfillmentStatus: 'FULFILLED', lineItems: [{ lineItemId: 'EB-L1', sku: 'BOOTS-42', title: 'Stivale', quantity: 1, lineItemFulfillmentStatus: 'FULFILLED', lineItemCost: { value: '100.00', currency: 'EUR' } }] })
    expect([await kept(order.id), await stock()]).toEqual([[], { 42: '5/5', 43: '1/1' }])
  })
  it('Shopify itself changed the order: an old read does not bring the old line back; while Shopify is asked nothing is written', async () => {
    const order = await readShopify()
    const row = { orderId: order.id, orderItemId: order.items[0].id, channel: 'SHOPIFY', way: 'SHOP', fromProductId: 'boots-42', fromSku: 'BOOTS-42', toProductId: 'boots-43', toSku: 'BOOTS-43', quantity: 1, fromLineRef: '501' }
    const { id } = await inside<any>(() => db().orderLineChange.create({ data: { ...row, state: 'ASKING', openOrderId: order.id } }))
    const both = shopifyOrder([{ id: 501, sku: 'BOOTS-42', quantity: 1, price: '100.00' }, { id: 502, sku: 'BOOTS-43', quantity: 1, price: '100.00' }])
    await readShopify(both)
    expect((await orderOf('7001')).items, 'nobody knows yet which lines are true').toHaveLength(1)
    await inside(async () => { await db().orderLineChange.update({ where: { id }, data: { state: 'DONE', openOrderId: null, toLineRef: '502' } }); await db().orderItem.update({ where: { id: order.items[0].id }, data: { productId: 'boots-43', sku: 'BOOTS-43', externalLineItemId: '502' } }) })
    await readShopify(both)
    await readShopify()
    expect((await orderOf('7001')).items).toMatchObject([{ id: order.items[0].id, externalLineItemId: '502', sku: 'BOOTS-43' }])
  })
})

describe('🔴 what a channel reads from us goes by its own line, never by the new SKU', () => {
  const ship = async (order: any, carrierCode = 'SENDCLOUD') => inside<any>(() => db().shipment.create({ data: { orderId: order.id, warehouseId: 'wh', carrierCode, status: 'SHIPPED', trackingNumber: 'TRACK-1', trackingCarrier: 'BRT', shippedAt: new Date(), weightGrams: 900, items: { create: [{ orderItemId: order.items[0].id, productId: 'boots-43', sku: 'BOOTS-43', quantity: 1 }] } }, include: { items: true } }))
  it('Amazon (a part parcel), eBay and Shopify get the number of the line they know', async () => {
    const [a, e] = [await readAmazon(), await readEbay()]
    await change(a, '43')
    const forAmazon = await inside(async () => buildConfirmationInputForShipment((await ship(a)).id))
    expect(forAmazon).toMatchObject({ amazonOrderId: '404-1', items: [{ amazonOrderItemId: 'AMZ-1', quantity: 1 }] })
    await inside<any>(() => db().stockLevel.updateMany({ where: { productId: 'boots-43' }, data: { quantity: 2, reserved: 0, available: 2 } }))
    await change(e, '43')
    const forEbay = await inside(async () => buildFulfillmentInputForShipment((await ship(e)).id))
    expect(forEbay!.input.lineItems).toEqual([{ lineItemId: 'EB-L1', quantity: 1 }])
    const s = await readShopify(shopifyOrder([{ id: 501, sku: 'BOOTS-42', quantity: 1, price: '100.00' }, { id: 503, sku: 'OTHER', quantity: 1, price: '1.00' }]))
    await inside<any>(() => db().stockLevel.updateMany({ where: { productId: 'boots-43' }, data: { quantity: 2, reserved: 0, available: 2 } }))
    await change(s, '43')
    const now = await orderOf('7001')
    expect(shopifyParcelLines(now.items, [{ orderItemId: s.items[0].id, quantity: 1 }])).toEqual([{ lineItemId: '501', quantity: 1 }])
    expect(JSON.stringify([forAmazon, forEbay])).not.toContain('BOOTS-43')
  })
  it('the invoice says what was ordered and paid; the packing slip says what is in the parcel, and what was ordered; customs says what is in it', async () => {
    const order = await readShopify()
    await change(order, '43')
    const invoice = await inside(() => invoiceHtml(order.id))
    expect([invoice.includes('BOOTS-42'), invoice.includes('BOOTS-43')]).toEqual([true, false])
    expect(await inside(() => packingSlipHtml(order.id))).toMatch(/<td[^>]*>BOOTS-43<\/td>\s*<td[^>]*>[^<]+<br><small>Ordinato · Ordered: BOOTS-42/)
    const parcel = await ship(await orderOf('7001'))
    const customs = await inside(() => customsDeclarationHtml(parcel.id))
    const paper = typeof customs === 'string' ? customs : customs.html
    expect([paper.includes('BOOTS-43'), paper.includes('BOOTS-42')]).toEqual([true, false])
  })
})

describe('🔴 a return: the channel says 42, 43 comes back, and the stock of 43 goes up', () => {
  const items = (channel: string) => inside(async () => (await db().return.findFirstOrThrow({ where: { channel }, include: { items: true } })).items)
  it('Amazon’s report and eBay name the old size', async () => {
    const [a, e] = [await readAmazon(), await readEbay()]
    await change(a, '43')
    await inside(() => ingestAmazonReturnRow({ 'Order ID': '404-1', 'Order date': '01-Dec-2026', 'Return request date': '20-Dec-2026', 'Return request status': 'Approved', 'Amazon RMA ID': 'RMA1', 'Merchant SKU': 'BOOTS-42', 'Return quantity': '1', 'Return reason': 'TOO-SMALL', 'Currency code': 'EUR' } as never, { isFba: false }))
    expect(await items('AMAZON')).toMatchObject([{ sku: 'BOOTS-43', productId: 'boots-43', orderItemId: a.items[0].id }])
    await inside<any>(() => db().stockLevel.updateMany({ where: { productId: 'boots-43' }, data: { quantity: 2, reserved: 0, available: 2 } }))
    await change(e, '43')
    await inside(() => ingestEbayReturn({ returnId: '5001', orderId: 'EB-1', state: 'RETURN_REQUESTED', status: 'RETURN_REQUESTED', creationInfo: { creationDate: { value: '2026-12-23T09:00:00.000Z' }, reason: 'WRONG_SIZE', item: { itemId: '110', transactionId: 'EB-L1', returnQuantity: 1 } } } as never))
    expect(await items('EBAY')).toMatchObject([{ sku: 'BOOTS-43', productId: 'boots-43', orderItemId: e.items[0].id }])
  })
  it('a refund at Shopify names the old size; a person may type the size in their hand or the one on the paper', async () => {
    const order = await readShopify()
    await change(order, '43')
    await inside(() => handleRefundCreate({ id: 81, order_id: 7001, created_at: '2026-12-24T09:00:00Z', refund_line_items: [{ quantity: 1, subtotal: '100.00', line_item: { id: 501, sku: 'BOOTS-42' } }] } as never))
    expect(await items('SHOPIFY')).toMatchObject([{ sku: 'BOOTS-43', productId: 'boots-43', orderItemId: order.items[0].id }])
    await inside<any>(() => db().return.deleteMany({}))
    const found = await inside(() => findReturnOrder('7001')) as { order: never }
    for (const sku of ['BOOTS-43', 'boots-42']) expect(await inside(() => resolveReturnLines([{ sku, quantity: 1 }], found.order, 'SHOPIFY'))).toEqual({ lines: [{ orderItemId: order.items[0].id, productId: 'boots-43', sku: 'BOOTS-43', quantity: 1 }] })
  })
  it('two lines whose sizes were swapped with each other: the channel’s word and the piece in the hand each find their own line', () => {
    const lines = [{ id: 'a', sku: 'L', orderedSku: 'M' }, { id: 'b', sku: 'M', orderedSku: 'L' }, { id: 'c', sku: 'S', orderedSku: null }]
    expect([lineBySku(lines, 'M', 'CHANNEL')?.id, lineBySku(lines, 'M', 'HAND')?.id, lineBySku(lines, ' s ', 'CHANNEL')?.id, lineBySku(lines, 'XL', 'HAND'), lineBySku(lines, null, 'HAND')]).toEqual(['a', 'b', 'c', undefined, undefined])
  })
})
