/**
 * An order of our own shop that LEFT, and is paid back whole weeks later (27 December 2026). The webhook of the shop calls it
 * CANCELLED, and then it was no sale and no refund: it took its sum out of a month that is over, and the takings of its day lost it
 * without a word. It is a sale on its day and a refund on the day of the money. One that was paid back before it left stays no sale.
 *
 * Every order is 122.00: 115.00 for the jacket and 7.00 for the shipping, with 22 % VAT = 100.00 + 22.00. Made-up names. Real SQL
 * (PGlite, production schema and policies).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inside, TEST_ISSUER } from '../../test-support/paper-shop.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 240_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { generateCorrispettiviDaily } from '../corrispettivi.service.js'
import { LABEL_STILL_PAID } from '../fulfillment/label-still-paid.js'
import { taxFile } from '../insights/tab-files.js'
import { overviewTab } from '../insights/tabs.js'
import { takingsByDay } from '../insights/takings.js'
import { ordersMoney } from '../orders/order-money.js'
import { readBook, total, type NumbersFilter } from './numbers.js'
import { periodOf, rangeOfDays } from './period.js'
import { COUNTS, SOLD_WHERE } from './sales.js'

const db = () => database.client as any
const NOW = new Date('2026-12-10T10:00:00Z')
const SHOP: NumbersFilter = { channels: ['SHOPIFY'], markets: [] }
const at = (day: string) => new Date(`${day}T10:00:00Z`)
const PAID_BACK = { financial_status: 'refunded', cancelled_at: null, fulfillment_status: 'fulfilled' }

/** `day`: when it was bought. As the webhook of the shop leaves it. */
const order = (id: string, day: string, shopifyMetadata: object | null, more: object = {}) => db().order.create({
  data: {
    id, channel: 'SHOPIFY', channelOrderId: `TEST-${id}`, marketplace: null, purchaseDate: at(day), createdAt: at(day), totalPrice: '122.00', currencyCode: 'EUR', status: 'CANCELLED', cancelledAt: at('2026-11-20'), customerName: 'Test Buyer', customerEmail: `${id}@example.test`,
    shippingAddress: { country_code: 'IT', zip: '40100', city: 'Testville' }, fulfillmentMethod: 'MFN', ...(shopifyMetadata ? { shopifyMetadata } : {}),
    items: { create: [{ id: `${id}-1`, productId: 'jacket', sku: 'TEST-JACKET-M', quantity: 1, price: '115.00' }] }, ...more,
  },
})
/** `cents` null: as live wrote it, without a refund of its own; the return then holds the pieces alone, not the shipping. */
const back = (orderId: string, day: string, cents: number | null, more: object = {}) => db().return.create({
  data: {
    id: `${orderId}-back`, orderId, channel: 'SHOPIFY', status: 'REFUNDED', refundStatus: 'REFUNDED', refundCents: 11_500, refundedAt: at(day), channelRefundedAt: at(day), createdAt: at(day), ...more,
    items: { create: [{ sku: 'TEST-JACKET-M', productId: 'jacket', orderItemId: `${orderId}-1`, quantity: 1, conditionGrade: 'NEW' }] },
    ...(cents === null ? {} : { refunds: { create: [{ amountCents: cents, channel: 'SHOPIFY', channelStatus: 'POSTED', channelPostedAt: at(day), createdAt: at(day) }] } }),
  },
})
const parcel = (id: string, orderId: string, more: object) => db().shipment.create({ data: { id, orderId, carrierCode: 'SENDCLOUD', status: 'SHIPPED', shippedAt: at('2026-10-04'), labelUrl: 'https://example.test/label.pdf', labelPrintedAt: at('2026-10-04'), costCents: 590, currencyCode: 'EUR', ...more } })

beforeAll(async () => {
  for (const [key, value] of Object.entries(TEST_ISSUER)) vi.stubEnv(`NEXUS_ISSUER_${key}`, value)
  database = await formulaDatabase()
  await inside(async () => {
    await db().accountSettings.create({ data: { businessName: 'Test shop', country: 'IT', timezone: 'Europe/Rome', currency: 'EUR' } })
    await db().marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'eBay IT', region: 'EU', currency: 'EUR', language: 'it', vatRate: 22 } })
    await db().product.create({ data: { id: 'jacket', sku: 'TEST-JACKET-M', name: 'Test jacket', basePrice: '115.00', costPrice: '45.00' } })
    await db().stockLocation.create({ data: { id: 'test-place', code: 'TEST', name: 'Test place', type: 'WAREHOUSE' } })
    // Sold on 3 October, sent, everything paid back on 20 November; the jacket is on the shelf again.
    await order('left', '2026-10-03', { ...PAID_BACK, refunds: [{ created_at: '2026-11-20T10:00:00Z' }] }, { shippedAt: at('2026-10-04') })
    await db().stockMovement.create({ data: { productId: 'jacket', locationId: 'test-place', change: -1, balanceAfter: 0, reason: 'RESERVATION_CONSUMED', referenceType: 'Order', referenceId: 'left', orderId: 'left', cogsCents: 4000 } })
    await parcel('left-parcel', 'left', {})
    await back('left', '2026-11-20', 12_200, { receivedAt: at('2026-11-19'), restockedAt: at('2026-11-19') })
    // An old row: the shop never sent the word "cancelled_at", the return says the pieces alone, and no refund stands beside it.
    await order('left-old', '2026-10-05', { financial_status: 'refunded' }, { cancelledAt: at('2026-11-20') })
    await parcel('left-old-parcel', 'left-old', { shippedAt: at('2026-10-06') })
    await back('left-old', '2026-11-20', null)
    // Nobody told Nexus of the refund but the state of the order; and its label was "cancelled" with the order, though it is paid.
    await order('left-silent', '2026-10-06', PAID_BACK, { cancelledAt: at('2026-11-21') })
    await parcel('left-silent-parcel', 'left-silent', { status: 'CANCELLED', cancelledAt: at('2026-11-21'), shippedAt: null, labelPrintedAt: at('2026-10-06'), costCents: 700, heldReason: `${LABEL_STILL_PAID}: the carrier did not take it back.` })
    // These never became a sale.
    await order('stayed', '2026-10-07', { ...PAID_BACK, fulfillment_status: null })
    await back('stayed', '2026-11-20', 12_200)
    await order('cancelled', '2026-10-08', { ...PAID_BACK, cancelled_at: '2026-10-09T10:00:00Z' }, { shippedAt: at('2026-10-08') })
    await back('cancelled', '2026-11-20', 12_200, { receivedAt: at('2026-11-20'), restockedAt: at('2026-11-20') })
    await order('no-words', '2026-10-09', null, { shippedAt: at('2026-10-09') })
    await back('no-words', '2026-11-20', 12_200)
  })
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })

const LEFT = ['left', 'left-old', 'left-silent']
const month = async (first: string, last: string) => total(await inside(() => readBook(rangeOfDays(first, last, 'Europe/Rome'), SHOP, { now: NOW })))
const day = (d: string) => { const { from, to } = rangeOfDays(d, d, 'Europe/Rome'); return { firstDay: d, lastDay: d, from, to, timeZone: 'Europe/Rome' } }
const asked = (first: string, last: string) => ({ period: periodOf({ key: 'custom', first, last, compare: 'none' }, 'Europe/Rome', NOW), filter: { ...SHOP, brands: [] }, fresh: true }) as never

describe('sent, and paid back whole later', () => {
  it('🔴 October keeps the sale, its goods and its label, each once', async () => {
    const t = await month('2026-10-01', '2026-10-31')
    expect(t).toMatchObject({ orders: 3, pieces: 3, paid: 36_600, vat: 6_600, sales: 30_000, refunds: 0 })
    // The kept cost of the first, the present cost of the two others. The label of a parcel that was "cancelled" with its order too.
    expect(t.goods.eur).toBe(4_000 + 2 * 4_500)
    expect(t.shipping).toEqual({ eur: 590 + 590 + 700, real: 590 + 590 + 700, estimate: 0 })
  })
  it('🔴 the money that went back stands in November, on its day, with the shipping, also when nobody wrote the shipping down', async () => {
    expect(await month('2026-11-20', '2026-11-20')).toMatchObject({ orders: 0, sales: 0, refunds: 20_000, refundedOrders: 2 })
    expect(await month('2026-11-21', '2026-11-21')).toMatchObject({ orders: 0, sales: 0, refunds: 10_000, refundedOrders: 1 })
    const t = await month('2026-11-01', '2026-11-30')
    expect(t.refunds).toBe(30_000)
    // The jacket that is on the shelf again gives back the cost it left with; the one of the cancelled order was never counted, so it gives nothing back. No label of October stands here a second time.
    expect([t.goods.eur, t.shipping.eur]).toEqual([-4_000, 0])
  })
  it('🔴 "cancelled orders" of the page counts only the ones that never became a sale', async () => {
    expect((await inside(() => overviewTab(asked('2026-10-01', '2026-10-31'), true))).about.cancelledOrders).toBe(3)
  })
  it('🔴 the VAT table: 66.00 in October, taken off again in November', async () => {
    const vat = async (first: string, last: string) => (await inside(() => taxFile(asked(first, last), 'vat'))).body
    expect(await vat('2026-10-01', '2026-10-31')).toContain('Home country,Italy,22,3,300.00,0.00,66.00,you')
    expect(await vat('2026-11-01', '2026-11-30')).toContain('Home country,Italy,22,0,0.00,300.00,-66.00,you')
  })
  it('the money card of such an order says what it brought and what went back', async () => {
    const money = await inside(() => ordersMoney([...LEFT, 'stayed', 'cancelled', 'no-words'], NOW))
    expect([...money.keys()].sort()).toEqual(LEFT)
    expect(money.get('left')).toMatchObject({ paid: 12_200, sales: 10_000, refunds: 10_000, paidBack: 12_200, shipping: 590, goods: 0 })
    expect(money.get('left-old')).toMatchObject({ paidBack: 12_200 })
  })
})

describe('the takings', () => {
  it('🔴 the day of the sale keeps it, the day of the money says what went back, on the page, in the list and in the file', async () => {
    const [sold] = (await inside(() => takingsByDay(day('2026-10-03')))).days
    expect(sold.file).toMatchObject({ orders: 1, buyersPaid: 12_200, paidBack: 0, outside: [], before: { orders: 0, sum: 0 } })
    const [returned] = (await inside(() => takingsByDay(day('2026-11-20')))).days
    expect(returned).toMatchObject({ day: '2026-11-20', file: { orders: 0, sum: 0, paidBack: 24_400 } })
    expect((await inside(() => taxFile(asked('2026-11-01', '2026-11-30'), 'takings'))).body).toContain('2026-11-20,"Shop and typed in, paid back on this day",,,,,-244.00,not taken off above')

    expect(await inside(() => generateCorrispettiviDaily('2026-10-03'))).toMatchObject({ orderCount: 1, grandTotal: 115, paidBack: 0 })
    const file = await inside(() => generateCorrispettiviDaily('2026-11-20'))
    expect(file).toMatchObject({ orderCount: 0, grandTotal: 0, paidBack: 244 })
    expect(file.xml).toContain('Paid back to buyers on this day, not taken off here: 244.00.')
  })
  it('🔴 one that was paid back before it left, and a cancelled one, are in no file', async () => {
    for (const d of ['2026-10-07', '2026-10-08', '2026-10-09']) expect((await inside(() => takingsByDay(day(d)))).days).toEqual([])
  })
})

it('🔴 the rule in SQL and the rule in words of Prisma pick the same orders', async () => {
  const [sql, words] = await inside(async () => [await db().$queryRaw<Array<{ id: string }>>`SELECT o.id FROM "Order" o WHERE ${COUNTS}`, await db().order.findMany({ where: { deletedAt: null, replacesReturnId: null, ...SOLD_WHERE }, select: { id: true } })])
  expect(sql.map((r: { id: string }) => r.id).sort()).toEqual(LEFT)
  expect(words.map((r: { id: string }) => r.id).sort()).toEqual(LEFT)
})
