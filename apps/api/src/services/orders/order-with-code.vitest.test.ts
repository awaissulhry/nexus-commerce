/**
 * An order of our own shop that was bought with a discount code comes into Nexus with the money the buyer really paid (30 December 2026):
 * each line, the shipping, the VAT, the most that can go back, and the sales of each product.
 *
 * The real reader of the shop's message, on real SQL (PGlite). The messages are written as Shopify's order webhook is: `price` of a line is
 * one piece before the code, `discount_allocations` the code's share of the whole line. Made-up names; no channel is called.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inside } from '../../test-support/paper-shop.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 180_000 })
let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, key) => Reflect.get(database.client, key) }) }))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(), addBulk: vi.fn(), getJob: vi.fn(), getJobCounts: vi.fn() }
  return {
    addJobSafely: async () => ({ enqueued: false, skipped: true }), redis: { connection: null }, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    getQueueStats: async () => ({}), initializeQueue: async () => true, closeQueue: async () => {}, getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
  }
})
vi.mock('../customer-cache.service.js', () => ({ linkAndRefreshCustomerForOrder: vi.fn(async () => undefined) }))
vi.mock('../order-events.service.js', () => ({ publishOrderEvent: vi.fn() }))
vi.mock('../shopify/marketing-consent.service.js', async (original) => ({ ...(await original<object>()), captureBuyerConsentQuietly: vi.fn() }))

import { handleOrderCreate, handleOrderUpdate } from '../../routes/shopify-webhooks.js'
import { drawPaper, PAPER_ORDER_SELECT, paperOf, type PaperOrder } from '../fiscal-paper.js'
import { readBook, type NumbersFilter } from '../numbers/numbers.js'
import { rangeOfDays } from '../numbers/period.js'
import { refundableOn } from '../refunds/refundable.js'
import { getTool } from '../agents/tool-registry.js'
import { MONEY_ITEM_SELECT, MONEY_ORDER_SELECT, paidOf } from './line-money.js'

const db = () => database.client as any
type Line = { id: number; sku: string; quantity: number; price: string; off?: string[] }
let number = 9000
/** The message of the shop. `ship`: the shipping line as Shopify writes it; `codes`: what the buyer typed. */
const message = (total: string, lines: Line[], more: Record<string, unknown> = {}) => ({
  id: ++number, name: `#T${number}`, created_at: '2026-12-10T10:00:00Z', updated_at: '2026-12-10T10:00:00Z', financial_status: 'paid', fulfillment_status: null, total_price: total, currency: 'EUR', taxes_included: true,
  email: 'buyer@example.test', customer: { id: 5, first_name: 'Test', last_name: 'Buyer' }, shipping_address: { country_code: 'IT', zip: '40100', city: 'Testville' },
  line_items: lines.map((l) => ({ id: number * 10 + l.id, sku: l.sku, title: l.sku, quantity: l.quantity, price: l.price, total_discount: '0.00', discount_allocations: (l.off ?? []).map((amount) => ({ amount, discount_application_index: 0 })) })),
  shipping_lines: [], ...more,
})
/** Reads the message as the shop sends it, and gives the order as every page and file reads it. */
async function comesIn(body: ReturnType<typeof message>) {
  await inside(() => handleOrderCreate(body as never))
  const order: any = await inside(() => db().order.findFirst({ where: { channelOrderId: String(body.id) }, select: { id: true, ...MONEY_ORDER_SELECT, items: { orderBy: { externalLineItemId: 'asc' }, select: { id: true, sku: true, ...MONEY_ITEM_SELECT } } } }))
  return { order, paid: paidOf(order) }
}
const CODE = (code: string, amount: string, type: string) => ({ discount_codes: [{ code, amount, type }], total_discounts: amount })
const jacketAndGloves = (off: [string[], string[]]): Line[] => [{ id: 1, sku: 'TEST-JACKET', quantity: 2, price: '50.00', off: off[0] }, { id: 2, sku: 'TEST-GLOVES', quantity: 1, price: '30.00', off: off[1] }]
const SHOP: NumbersFilter = { channels: ['SHOPIFY'], markets: [] }

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().accountSettings.create({ data: { businessName: 'Test shop', country: 'IT', timezone: 'Europe/Rome', currency: 'EUR' } })
    for (const [id, price] of [['TEST-JACKET', '50.00'], ['TEST-GLOVES', '30.00']]) await db().product.create({ data: { id, sku: id, name: id, basePrice: price } })
  })
})
afterAll(() => database?.close())

describe('a code of 10 % on everything', () => {
  it('each line is worth what was paid for it, the shipping stays whole, and the VAT is the one of the paid money', async () => {
    const { order, paid } = await comesIn(message('126.90', jacketAndGloves([['10.00'], ['3.00']]), { ...CODE('TEN', '13.00', 'percentage'), shipping_lines: [{ price: '9.90', discounted_price: '9.90', discount_allocations: [] }] }))
    expect(paid).toEqual({ lines: [{ value: 10000, discount: 1000, paid: 9000 }, { value: 3000, discount: 300, paid: 2700 }], shipping: 990, other: 0, discount: 1300, total: 12690, notes: [] })
    expect(await inside(() => refundableOn(order.id))).toMatchObject({ paidCents: 12690, refundedCents: 0, leftCents: 12690 })
    const row = await inside(() => db().order.findUnique({ where: { id: order.id }, select: PAPER_ORDER_SELECT })) as PaperOrder
    const paper = drawPaper(paperOf(row))
    // Claude reads the code and what was paid for each line, not only its full price.
    const read = await inside(() => getTool('order-detail')!.handler({ orderId: order.id }, { userId: null, via: 'claude', can: () => true } as never)) as { data: any }
    expect(read.data).toMatchObject({ totalPrice: 126.9, discountCodes: [{ code: 'TEN', tookOff: 13 }] })
    expect(read.data.items.map((i: any) => [i.sku, i.lineTotal, i.paid]).sort()).toEqual([['TEST-GLOVES', 30, 27], ['TEST-JACKET', 100, 90]])
    expect({ gross: paper.gross, net: paper.net, vat: paper.vat, discount: paper.discount }).toEqual({ gross: 126.9, net: 104.02, vat: 22.88, discount: 13 })
  })
})

describe('🔴 a code for free shipping takes nothing off the goods', () => {
  // The buyer paid 130.00 for the goods and nothing for the parcel, however the message says it.
  const said: Array<[string, Record<string, unknown>]> = [
    ['the share of the code stands on the shipping line, its price does not know it', { shipping_lines: [{ price: '9.90', discounted_price: '9.90', discount_allocations: [{ amount: '9.90', discount_application_index: 0 }] }] }],
    ['the discounted price holds the code already: it is not taken off twice', { shipping_lines: [{ price: '9.90', discounted_price: '0.00', discount_allocations: [{ amount: '9.90', discount_application_index: 0 }] }] }],
    ['only the list of the codes says it', { shipping_lines: [{ price: '9.90', discounted_price: '9.90', discount_allocations: [] }] }],
  ]
  for (const [name, shipping] of said) it(name, async () => {
    const { order, paid } = await comesIn(message('130.00', jacketAndGloves([[], []]), { ...CODE('FREE', '9.90', 'shipping'), ...shipping }))
    expect(paid).toEqual({ lines: [{ value: 10000, discount: 0, paid: 10000 }, { value: 3000, discount: 0, paid: 3000 }], shipping: 0, other: 0, discount: 0, total: 13000, notes: [] })
    expect(await inside(() => refundableOn(order.id))).toMatchObject({ leftCents: 13000 })
  })
  it('a cheaper parcel and a code on it: both are taken off once', async () => {
    const { paid } = await comesIn(message('134.90', jacketAndGloves([[], []]), { shipping_lines: [{ price: '9.90', discounted_price: '7.90', discount_allocations: [{ amount: '2.00' }, { amount: '3.00' }] }] }))
    expect(paid).toMatchObject({ lines: [{ paid: 10000 }, { paid: 3000 }], shipping: 490, other: 0, total: 13490, notes: [] })
  })
  it('without any code the shipping is what it was', async () => {
    const { paid } = await comesIn(message('139.90', jacketAndGloves([[], []]), { shipping_lines: [{ price: '9.90' }] }))
    expect(paid).toMatchObject({ lines: [{ paid: 10000 }, { paid: 3000 }], shipping: 990, total: 13990, notes: [] })
  })
})

describe('🔴 a code for one product: its sales are less, not those of the other one', () => {
  it('the numbers of each product hold what was paid for it', async () => {
    const { order, paid } = await comesIn({ ...message('80.00', [{ id: 1, sku: 'TEST-JACKET', quantity: 1, price: '60.00', off: ['10.00'] }, { id: 2, sku: 'TEST-GLOVES', quantity: 1, price: '30.00', off: [] }], CODE('JACKET', '10.00', 'fixed_amount')), created_at: '2026-10-05T10:00:00Z' })
    expect(paid.lines.map((l) => l.paid)).toEqual([5000, 3000])
    const lines = await inside(async () => { const span = rangeOfDays('2026-10-05', '2026-10-05', 'Europe/Rome'); return (await readBook(span, SHOP)).lines.filter((l) => l.orderId === order.id) })
    expect(Object.fromEntries(lines.map((l) => [l.sku, l.paidCents]))).toEqual({ 'TEST-JACKET': 5000, 'TEST-GLOVES': 3000 })
  })
  it('🔴 a code of 100 % that a person made in Shopify: the goods are sold for nothing, not at their full price', async () => {
    const { order, paid } = await comesIn({ ...message('0.00', [{ id: 1, sku: 'TEST-GLOVES', quantity: 1, price: '30.00', off: ['30.00'] }], CODE('GIFT', '30.00', 'percentage')), created_at: '2026-10-09T10:00:00Z' })
    expect(paid).toMatchObject({ lines: [{ value: 3000, discount: 3000, paid: 0 }], total: 0, notes: [] })
    expect(await inside(() => refundableOn(order.id))).toMatchObject({ paidCents: 0, leftCents: 0 })
    const lines = await inside(async () => (await readBook(rangeOfDays('2026-10-09', '2026-10-09', 'Europe/Rome'), SHOP)).lines.filter((l) => l.orderId === order.id))
    expect(lines.map((l) => [l.pieces, l.paidCents, l.netEur, l.apart])).toEqual([[1, 0, 0, null]])
  })
  it('🔴 a code of 100 % and a free gift of 0.00 beside it: sold for nothing, not "no price yet"', async () => {
    const { order } = await comesIn({ ...message('0.00', [{ id: 1, sku: 'TEST-GLOVES', quantity: 1, price: '30.00', off: ['30.00'] }, { id: 2, sku: 'TEST-GIFT', quantity: 1, price: '0.00' }], CODE('GIFT', '30.00', 'percentage')), created_at: '2026-10-11T10:00:00Z' })
    const lines = await inside(async () => (await readBook(rangeOfDays('2026-10-11', '2026-10-11', 'Europe/Rome'), SHOP)).lines.filter((l) => l.orderId === order.id))
    expect(lines.map((l) => [l.sku, l.paidCents, l.apart]).sort()).toEqual([['TEST-GIFT', 0, null], ['TEST-GLOVES', 0, null]])
  })
  it('a message that names the code and no line: shared by value, as before; a strange message breaks nothing', async () => {
    const odd = { ...message('81.00', [{ id: 1, sku: 'TEST-JACKET', quantity: 1, price: '60.00' }, { id: 2, sku: 'TEST-GLOVES', quantity: 1, price: '30.00' }], CODE('NINE', '9.00', 'fixed_amount')), created_at: '2026-10-07T10:00:00Z' }
    ;(odd.line_items[0] as any).discount_allocations = null; (odd.line_items[1] as any).discount_allocations = { amount: 'x' }
    const { order, paid } = await comesIn(odd)
    expect(paid.lines.map((l) => l.paid)).toEqual([5400, 2700])
    const lines = await inside(async () => (await readBook(rangeOfDays('2026-10-07', '2026-10-07', 'Europe/Rome'), SHOP)).lines.filter((l) => l.orderId === order.id))
    expect(Object.fromEntries(lines.map((l) => [l.sku, l.paidCents]))).toEqual({ 'TEST-JACKET': 5400, 'TEST-GLOVES': 2700 })
  })
  it('the same message again, and a later one, change no money', async () => {
    const body = message('72.00', [{ id: 1, sku: 'TEST-JACKET', quantity: 2, price: '40.00', off: ['8.00'] }], CODE('TEN', '8.00', 'percentage'))
    await comesIn(body)
    await inside(() => handleOrderUpdate({ ...body, updated_at: '2026-12-11T10:00:00Z' } as never))
    const { paid } = await comesIn(body)
    expect(paid).toMatchObject({ lines: [{ value: 8000, discount: 800, paid: 7200 }], total: 7200, notes: [] })
  })
})
