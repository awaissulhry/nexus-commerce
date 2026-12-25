/**
 * Returns — the money faults the checkers of 25 December 2026 found: two grades in one return, the rest of an order that has no name,
 * a fee where the channel allows none, another size for one of two things, one piece in two returns, money that Amazon paid already.
 * Real SQL (PGlite, production schema) and the real routes; no channel, carrier or buyer is reached.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { CheckDone, FindAnswer, PayQuestion, ReturnRules, ReturnsToDo, ReturnWindow, StationToday, StationView } from '@nexus/shared/returns'
import { formulaDatabase } from '../test-support/formula-database.js'
import { inside, noQueue, returnsApp, returnsShop, sizedJacket } from '../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => noQueue(() => vi.fn()))
const ebay = vi.hoisted(() => ({ sent: [] as Array<{ url: string; body: any }>, refunds: [] as unknown[] }))
vi.mock('../services/connection-resolver.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), tryResolveConnection: async () => ({ id: 'test-ebay' }) }))
vi.mock('../services/ebay-auth.service.js', () => ({ ebayAuthService: { getValidToken: async () => 'token' }, EbayAuthService: class {} }))
vi.mock('../services/cx/connectors/ebay/client.js', async (importOriginal) => ({ ...(await importOriginal<object>()), ebayFetch: async (_id: string, url: string, opts: { body: string }) => { ebay.sent.push({ url, body: JSON.parse(opts.body) }); return new Response(JSON.stringify({ refundId: '900' }), { status: 200 }) } }))
vi.mock('../services/ebay-orders.service.js', () => ({ fetchEbayOrderById: async () => ({ paymentSummary: { refunds: ebay.refunds } }) }))
vi.mock('../services/gateway/gateway.js', async (importOriginal) => ({ ...(await importOriginal<object>()), gatewayFetch: async () => { throw new Error('no channel in a test') } }))
vi.mock('../services/credit-note.service.js', () => ({ assignCreditNoteNumber: vi.fn(async () => null) }))

const { settleAmazonRefundsFromRecords, confirmFoundRefund } = await import('../services/refunds/settle-refund.service.js')
const { assignCreditNoteNumber } = await import('../services/credit-note.service.js')
const { refundableOn } = await import('../services/refunds/refundable.js')
const { swapsTick } = await import('../services/returns/desk/swap.js')
const { findClaims } = await import('../services/returns/desk/claims.js')
const { ingestEbayReturn } = await import('../services/ebay-returns/ingest.service.js')
const { ingestShopifyReturn } = await import('../services/shopify-returns/ingest.service.js')
const { ingestAmazonReturnRow } = await import('../services/amazon-returns/ingest.service.js')

vi.setConfig({ testTimeout: 30_000 })
let app: FastifyInstance
let http: Awaited<ReturnType<typeof returnsApp>>
let shop: Awaited<ReturnType<typeof returnsShop>>
let press = 0
const D = '/returns/desk'
const get = async <T>(path: string): Promise<T> => { const r = await http.get(`${D}${path}`); expect(r.status, `${path}: ${JSON.stringify(r.body).slice(0, 300)}`).toBe(200); return r.body as T }
const post = (path: string, body: unknown = {}) => http.send('POST', `${D}${path}`, body, { 'idempotency-key': `money-${++press}` })
const question = async (id: string, body: unknown = {}) => { const r = await post(`/${id}/pay-question`, body); expect(r.status).toBe(200); return r.body as PayQuestion }
const hours = (n: number) => new Date(Date.now() - n * 3_600_000)
const DAY = 24

interface Line { sku?: string; productId?: string; quantity?: number; price?: string; back?: number }
const M: Line = { sku: 'TEST-JACKET-M', productId: 'jacket-M', price: '100.00' }
const GLOVES: Line = { sku: 'TEST-SKU', productId: 'test-product', price: '50.00' }
/** An order with these lines, and one return of the pieces that come back (`back`, else all). An eBay price is the whole line. */
async function parcel(channel: string, lines: Line[], order: Record<string, unknown> = {}, data: Record<string, unknown> = {}, item: Record<string, unknown> = {}) {
  const key = ++press
  const total = lines.reduce((n, l) => n + Number(l.price) * (channel === 'EBAY' ? 1 : l.quantity ?? 1), 0)
  const made = await shop.order({ channel, totalPrice: total.toFixed(2), deliveredAt: hours(6 * DAY), items: { create: lines.map((l, i) => ({ id: `ml-${key}-${i}`, sku: l.sku, productId: l.productId, quantity: l.quantity ?? 1, price: l.price })) }, ...order })
  const back = lines.flatMap((l, i) => ((l.back ?? l.quantity ?? 1) ? [{ id: `mi-${key}-${i}`, sku: l.sku!, productId: l.productId!, orderItemId: `ml-${key}-${i}`, quantity: l.back ?? l.quantity ?? 1, ...item }] : []))
  const id = await shop.ret(made, { reason: 'unwanted item', status: 'RECEIVED', receivedAt: hours(3), arrivalFrom: 'US', authorizedAt: hours(70), requestedAt: hours(72), items: { create: back }, ...data })
  return { id, order: made, items: back.map((b) => b.id), lines: lines.map((_, i) => `ml-${key}-${i}`) }
}
const GRADED = { status: 'RESTOCKED', inspectedAt: hours(2), restockedAt: hours(2) }
const NEW = { conditionGrade: 'NEW', disposition: 'SELLABLE' }

beforeAll(async () => {
  process.env.NEXUS_ENABLE_EBAY_REFUND = 'true'
  database = await formulaDatabase()
  shop = await returnsShop(database)
  await sizedJacket(database, { M: 5, L: 5, XL: 5 })
  http = await returnsApp({ desk: true })
  app = http.app
}, 180_000)
afterAll(async () => { delete process.env.NEXUS_ENABLE_EBAY_REFUND; await app?.close(); await database?.close() }, 60_000)
beforeEach(() => { ebay.sent.length = 0; ebay.refunds = []; vi.mocked(assignCreditNoteNumber).mockClear() })

describe('two pieces, two grades (09-1)', () => {
  it('🔴 each piece gets the percent of its own grade: in the row, the question, for many, and in the payment', async () => {
    const { id, items } = await parcel('EBAY', [{ ...M, quantity: 2, price: '200.00' }])
    const checked = await post(`/${id}/check`, { pieces: [{ itemId: items[0], pieces: 1, grade: 'NEW' }, { itemId: items[0], pieces: 1, grade: 'DAMAGED' }] })
    expect(checked.status).toBe(200)
    expect((checked.body as CheckDone).row.toPay).toEqual({ cents: 15000, currency: 'EUR' })
    const q = await question(id)
    expect(q).toMatchObject({ now: 15000, offPercent: null })
    expect(q.pieces.map((p) => [p.grade, p.offPercent, p.to.cents]).sort()).toEqual([['DAMAGED', 50, 5000], ['NEW', 0, 10000]])
    expect((await get<{ lines: Array<{ amount: unknown; held: string | null }> }>(`/bulk?act=pay&ids=${id}`)).lines[0]).toMatchObject({ held: null, amount: { cents: 15000 } })
    // One percent for all of them, when a person says so.
    expect((await question(id, { offPercent: 20 })).now).toBe(16000)
    const paid = await post(`/${id}/pay`, { expect: 15000 })
    expect(paid.body).toMatchObject({ channelOutcome: 'OK' })
    expect(ebay.sent[0].body.orderLevelRefundAmount.value).toBe('150.00')
    expect(await shop.row(id)).toMatchObject({ offPercent: null, refunds: [{ amountCents: 15000 }] })
  })
  it('🔴 goods that were not right: nothing is taken off any of them', async () => {
    const { id, items } = await parcel('EBAY', [{ ...M, quantity: 2, price: '200.00' }], {}, { reason: 'arrived damaged' })
    const checked = await post(`/${id}/check`, { pieces: [{ itemId: items[0], pieces: 1, grade: 'NEW' }, { itemId: items[0], pieces: 1, grade: 'DAMAGED' }] })
    expect((checked.body as CheckDone).row.toPay).toEqual({ cents: 20000, currency: 'EUR' })
  })
  it('🔴 three pieces for one odd sum, looked at one by one, are that sum again (09-18)', async () => {
    // 3 × €33.34 and gloves for €50, less one cent: the jackets were €100.01 or €100.02.
    const { id, items } = await parcel('SHOPIFY', [{ ...M, quantity: 3, price: '33.34' }, { ...GLOVES, back: 0 }], { totalPrice: '150.01' })
    const paid = (await get<StationView>(`/${id}/station`)).row.paid!.cents
    const checked = await post(`/${id}/check`, { pieces: [1, 2, 3].map(() => ({ itemId: items[0], pieces: 1, grade: 'NEW' })) })
    const { row } = checked.body as CheckDone
    expect(paid % 3).not.toBe(0)
    expect([row.pieces.length, row.pieces.reduce((n, p) => n + p.paid!.cents, 0), row.toPay!.cents]).toEqual([3, paid, paid])
  })
})

describe('the whole order comes back, and more was paid than its pieces (09-7)', () => {
  it('🔴 the question names the sum and the law, with an empty tick; a tick pays it', async () => {
    const { id } = await parcel('EBAY', [M], { totalPrice: '106.90' }, GRADED, NEW)
    const q = await question(id)
    expect(q).toMatchObject({ now: 10000, left: 690, firstShipping: { cents: 690, on: false, sure: false } })
    expect(q.firstShipping.words).toContain('€6.90 more was paid')
    expect(q.firstShipping.words).toContain('law')
    expect((await get<{ lines: Array<{ says: string | null }> }>(`/bulk?act=pay&ids=${id}`)).lines[0].says).toContain('€6.90 more was paid')
    expect(await question(id, { firstShipping: true })).toMatchObject({ now: 10690, firstShipping: { on: true } })
    expect((await post(`/${id}/pay`, { firstShipping: true, expect: 10690 })).body).toMatchObject({ channelOutcome: 'OK' })
  })
  it('🔴 the station says it before "Done, pay"', async () => {
    const { id } = await parcel('EBAY', [M], { totalPrice: '106.90' })
    const grade = (await get<StationView>(`/${id}/station`)).grades.find((g) => g.grade === 'NEW')!
    expect([grade.toPay!.cents, grade.happens.find((h) => h.icon === 'money')!.sub]).toEqual([10000, expect.stringContaining('€6.90 more was paid')])
  })
  it('only a part comes back, or the channel named the shipping: nothing is asked', async () => {
    const part = await parcel('EBAY', [M, { ...GLOVES, back: 0 }], { totalPrice: '156.90' }, GRADED, NEW)
    expect((await question(part.id)).firstShipping).toMatchObject({ cents: null, on: false })
    const named = await parcel('SHOPIFY', [M], { totalPrice: '106.90', shopifyMetadata: { shipping_lines: [{ price: '6.90', discounted_price: '6.90' }] } }, GRADED, NEW)
    expect(await question(named.id)).toMatchObject({ now: 10690, firstShipping: { cents: 690, on: true, sure: true } })
  })
})

describe('paid once, and not all of it (09-10)', () => {
  it('🔴 it says what is left of these pieces, and where a person pays it', async () => {
    const { id, items } = await parcel('EBAY', [M], {}, GRADED, NEW)
    expect((await post(`/${id}/pay`, { how: 'BANK', pieces: [{ itemId: items[0], cents: 5000 }], expect: 5000 })).status).toBe(200)
    expect((await get<ReturnWindow>(`/${id}`)).acts.pay.held).toContain('€50.00 is left. Pay it on eBay')
    expect((await question(id)).held).toContain('€50.00 is left')
    expect((await get<ReturnWindow>(`/${id}`)).money.more).toMatchObject({ words: '€50.00 is left. Pay it on eBay.', page: { url: expect.stringContaining('ebay') } })
    const whole = await parcel('EBAY', [M], {}, GRADED, NEW)
    await post(`/${whole.id}/pay`, { how: 'BANK', expect: 10000 })
    expect((await get<ReturnWindow>(`/${whole.id}`)).acts.pay.held).toBe('It is paid back already.')
  })
  it('🔴 wear taken off on purpose is not "left", also not when a person paid it on the channel', async () => {
    const worn = { conditionGrade: 'DAMAGED', disposition: 'REFURBISH' }
    const { id } = await parcel('AMAZON', [M], {}, { status: 'INSPECTING', inspectedAt: hours(2), channelReturnId: null }, worn)
    expect((await post(`/${id}/paid`, { cents: 5000 })).status).toBe(200)
    expect((await get<ReturnWindow>(`/${id}`)).money.more).toBeNull()
    const less = await parcel('AMAZON', [M], {}, { status: 'INSPECTING', inspectedAt: hours(2), channelReturnId: null }, worn)
    await post(`/${less.id}/paid`, { cents: 4000 })
    expect((await get<ReturnWindow>(`/${less.id}`)).money.more).toMatchObject({ words: '€10.00 is left. Pay it in Seller Central.' })
  })
  it('🔴 the rest was paid later on Shopify: nothing is left, and the window names it; its own address leads to the return', async () => {
    const { id, items, order } = await parcel('SHOPIFY', [M, { ...GLOVES, back: 0 }], {}, GRADED, NEW)
    await post(`/${id}/pay`, { how: 'BANK', pieces: [{ itemId: items[0], cents: 4000 }], expect: 4000 })
    expect((await get<ReturnWindow>(`/${id}`)).money.more!.words).toBe('€60.00 is left. Pay it on Shopify, it comes back here by itself.')
    const rest = await inside(() => shop.db.return.create({ data: { orderId: order.id, channel: 'SHOPIFY', rmaNumber: 'TEST-REST-1', status: 'REJECTED', refundStatus: 'REFUNDED', closedAt: new Date(), channelData: { restOf: id }, refunds: { create: { amountCents: 6000, currencyCode: 'EUR', kind: 'CASH', channel: 'SHOPIFY', channelStatus: 'POSTED', channelPostedAt: new Date() } } } as never }))
    const seen = await get<ReturnWindow>(`/${rest.id}`)
    expect([seen.row.id, seen.money.more, seen.money.lines.find((l) => l.words.startsWith('More, paid on Shopify'))?.amount]).toEqual([id, null, '€60.00'])
    expect((await get<FindAnswer>('/find?code=TEST-REST-1')).returns).toEqual([])
  })
})

const inToDo = async (id: string) => (await get<ReturnsToDo>('/to-do')).rows.find((r) => r.id === id) ?? null
const history = async (id: string) => (await get<{ events: Array<{ words: string; sub: string | null }> }>(`/${id}/history`)).events
/** What Amazon's money list says of a refund: the price without its VAT, the VAT and the shipping apart. */
const record = (orderId: string, cents: { price: number; tax?: number; shipping?: number }, at = hours(20)) => inside(() => shop.db.financialTransaction.create({ data: { orderId, transactionType: 'Refund', transactionDate: at, amount: -cents.price / 100, currencyCode: 'EUR', grossRevenue: 0, netRevenue: 0, status: 'Completed', amazonMetadata: { isRefund: true, ...(cents.tax === undefined ? {} : { tax: cents.tax / 100, shipping: (cents.shipping ?? 0) / 100 }) } } as never }))
const settle = () => inside(() => settleAmazonRefundsFromRecords())
const RETURNED = { ...GRADED, channelReturnId: null }

describe('Amazon paid the buyer already (09-4)', () => {
  it('🔴 its money list closes the return: nothing is asked of a person, and no credit note number is taken', async () => {
    const { id, order } = await parcel('AMAZON', [M], { totalPrice: '106.90' }, RETURNED, NEW)
    await record(order.id, { price: 8197, tax: 1803, shipping: 690 })
    expect((await inside(() => refundableOn(order.id)))).toMatchObject({ refundedCents: 10690, leftCents: 0 })
    await settle()
    expect(await shop.row(id)).toMatchObject({ refundStatus: 'REFUNDED', refunds: [{ amountCents: 10690, channelStatus: 'POSTED', confirmedHow: 'AMAZON_RECORD' }] })
    expect(await inToDo(id)).toBeNull()
    expect((await get<ReturnWindow>(`/${id}`)).row.money).toMatchObject({ words: 'Paid by Amazon' })
    expect((await history(id)).map((e) => e.words)).toContainEqual(expect.stringContaining('Closed: Amazon paid €106.90'))
    expect(vi.mocked(assignCreditNoteNumber)).not.toHaveBeenCalled()
    // A second run finds nothing more to do.
    await settle()
    expect((await shop.row(id)).refunds).toHaveLength(1)
  })
  it('🔴 one of two things of the order: closed too, and never "pay €50 more"', async () => {
    const { id, order } = await parcel('AMAZON', [M, { ...GLOVES, back: 0 }], {}, RETURNED, NEW)
    await record(order.id, { price: 8197, tax: 1803 })
    expect((await get<ReturnWindow>(`/${id}`)).row.toPay).toBeNull()
    await settle()
    expect((await shop.row(id)).refunds).toMatchObject([{ amountCents: 10000 }])
  })
  it('🔴 only a part was paid: it stays open, and the row asks for the rest alone', async () => {
    const { id, order } = await parcel('AMAZON', [M, { ...GLOVES, back: 0 }], {}, RETURNED, NEW)
    await record(order.id, { price: 3279, tax: 721 })
    await settle()
    expect((await shop.row(id)).refunds).toHaveLength(0)
    expect((await inToDo(id))?.toPay).toEqual({ cents: 6000, currency: 'EUR' })
    const q = await question(id)
    expect([q.now, q.warn]).toEqual([6000, expect.stringContaining('€40.00 went back already')])
  })
  it('🔴 a record of before December 2026 holds the price alone: its VAT is the one of the sale', async () => {
    const { id, order } = await parcel('AMAZON', [M], {}, RETURNED, NEW)
    await inside(() => shop.db.financialTransaction.create({ data: { orderId: order.id, transactionType: 'Order', transactionDate: hours(8 * DAY), amount: 100, currencyCode: 'EUR', grossRevenue: 81.97, netRevenue: 70, status: 'Completed', amazonMetadata: { principal: 81.97, tax: 18.03 } } as never }))
    await record(order.id, { price: 8197 })
    await settle()
    expect((await shop.row(id)).refunds).toMatchObject([{ amountCents: 10000, confirmedHow: 'AMAZON_RECORD' }])
  })
  it('🔴 two returns of one order, both paid: each one its own sum; only one of them paid: nobody guesses which', async () => {
    const two = async () => { const p = await parcel('AMAZON', [M, { ...GLOVES, back: 0 }], {}, RETURNED, NEW); return { p, other: await shop.ret(p.order, { reason: 'unwanted item', requestedAt: hours(72), authorizedAt: hours(70), arrivalFrom: 'US', ...RETURNED }, { sku: GLOVES.sku!, productId: GLOVES.productId!, orderItemId: p.lines[1], ...NEW }) } }
    const both = await two()
    await record(both.p.order.id, { price: 10000, tax: 0 })
    await record(both.p.order.id, { price: 5000, tax: 0 }, hours(10))
    const one = await two()
    await record(one.p.order.id, { price: 5000, tax: 0 })
    await settle()
    const cents = async (id: string) => (await shop.row(id)).refunds.map((r) => r.amountCents)
    expect([await cents(both.p.id), await cents(both.other), await cents(one.p.id), await cents(one.other)]).toEqual([[10000], [5000], [], []])
  })
  it('🔴 a record from before the buyer asked, and one that belongs to another return, prove nothing', async () => {
    const early = await parcel('AMAZON', [M], {}, RETURNED, NEW)
    await record(early.order.id, { price: 8197, tax: 1803 }, hours(10 * DAY))
    const { id, order } = await parcel('AMAZON', [{ ...M, quantity: 2, back: 1 }], {}, RETURNED, NEW)
    expect((await post(`/${id}/paid`, { cents: 10000 })).status).toBe(200)
    await record(order.id, { price: 8197, tax: 1803 })
    const other = await shop.ret(order, { reason: 'unwanted item', requestedAt: hours(72), authorizedAt: hours(70), arrivalFrom: 'US', ...GRADED }, { sku: 'TEST-JACKET-M', productId: 'jacket-M', orderItemId: (await shop.row(id)).items[0].orderItemId, ...NEW })
    await settle()
    expect([(await shop.row(early.id)).refunds.length, (await shop.row(other)).refunds.length]).toEqual([0, 0])
  })
})

describe('two tries without an answer, and the first one was paid (09-9)', () => {
  it('🔴 the first is paid and the second is closed in the same step: live allows one open refund', async () => {
    const { id } = await parcel('SHOPIFY', [M], {}, { ...GRADED, refundStatus: 'CHANNEL_UNKNOWN' }, NEW)
    const [first, second] = await inside(async () => [
      await shop.db.refund.create({ data: { returnId: id, amountCents: 10000, currencyCode: 'EUR', kind: 'CASH', channel: 'SHOPIFY', channelStatus: 'FAILED', channelError: 'no refund was there' } as never }),
      await shop.db.refund.create({ data: { returnId: id, amountCents: 10000, currencyCode: 'EUR', kind: 'CASH', channel: 'SHOPIFY', channelStatus: 'UNKNOWN' } as never }),
    ])
    expect(await inside(() => confirmFoundRefund(id, first.id, { how: 'SHOPIFY', at: new Date(), amountCents: 10000, channelRefundId: 'r-1' }))).toMatchObject({ result: 'confirmed' })
    expect((await shop.row(id)).refunds.map((r) => [r.id, r.channelStatus])).toEqual(expect.arrayContaining([[first.id, 'POSTED'], [second.id, 'FAILED']]))
  })
})

describe('a fee where the channel allows none (09-5)', () => {
  const late = { deliveredAt: hours(40 * DAY), purchaseDate: hours(44 * DAY) }
  it.each([['EBAY'], ['AMAZON']])('🔴 %s: no fee is taken, whatever row says so, and Rules names it', async (channel) => {
    const { id } = await parcel(channel, [M], late, RETURNED, NEW)
    const [exception, base, old] = await inside(async () => [
      await shop.db.returnException.create({ data: { name: `Fee for all ${channel}`, feePercent: 15 } as never }),
      await shop.db.returnPolicy.create({ data: { channel, windowDays: 30, restockingFeePct: 10 } as never }),
      await shop.db.returnPolicy.create({ data: { channel, marketplace: 'IT', windowDays: 30, restockingFeePct: 20 } as never }),
    ])
    try {
      expect(await question(id)).toMatchObject({ now: 10000, feeCents: 0 })
      const rules = await get<ReturnRules>('/rules')
      const name = channel === 'EBAY' ? 'eBay' : 'Amazon'
      expect(rules.exceptions.find((e) => e.id === exception.id)!.warn).toContain('not taken on eBay')
      expect(rules.exceptions.find((e) => e.id === `old:${old.id}`)!.warn).toContain(`not taken on ${name}`)
      expect(rules.lines.find((l) => l.id === 'fee')!.cells[channel as 'EBAY']).toEqual({ lock: expect.stringContaining('10 % of the old page are not taken') })
    } finally { await inside(async () => { await shop.db.returnException.delete({ where: { id: exception.id } }); await shop.db.returnPolicy.deleteMany({ where: { id: { in: [base.id, old.id] } } }) }) }
  })
  it('Shopify allows one: it is taken, without a warning', async () => {
    const { id } = await parcel('SHOPIFY', [M], late, GRADED, NEW)
    const exception = await inside(() => shop.db.returnException.create({ data: { name: 'Fee for our shop', feePercent: 15, channels: ['SHOPIFY'] } as never }))
    try {
      expect(await question(id)).toMatchObject({ now: 8500, feeCents: 1500 })
      expect((await get<ReturnRules>('/rules')).exceptions.find((e) => e.id === exception.id)!.warn).toBeNull()
    } finally { await inside(() => shop.db.returnException.delete({ where: { id: exception.id } })) }
  })
})

describe('another size for one of two things (09-2, 09-6)', () => {
  it('🔴 the other thing gets a return of its own, and its money waits there', async () => {
    const { id, items, order } = await parcel('SHOPIFY', [M, GLOVES], {}, { returnTrackingNumber: 'TEST-TRACK-1' })
    const swap = await post(`/${id}/swap`, { itemId: items[0], toProductId: 'jacket-L', leaves: 'HERE', label: false, note: false })
    expect(swap.status, JSON.stringify(swap.body)).toBe(200)
    const all = await inside(() => shop.db.return.findMany({ where: { orderId: order.id }, include: { items: true } }))
    const other = all.find((r) => r.id !== id)!
    expect([all.length, all.find((r) => r.id === id)!.items.map((i) => i.id), other.items.map((i) => [i.id, i.sku])]).toEqual([2, [items[0]], [[items[1], 'TEST-SKU']]])
    expect(other).toMatchObject({ status: 'RECEIVED', channel: 'SHOPIFY', arrivalFrom: 'US', returnTrackingNumber: 'TEST-TRACK-1', channelReturnId: null })
    expect((await get<FindAnswer>('/find?code=TEST-TRACK-1')).returns.map((r) => r.id).sort()).toEqual([id, other.id].sort())
    await post(`/${other.id}/check`, { pieces: [{ itemId: items[1], grade: 'NEW' }] })
    expect(await inToDo(other.id)).toMatchObject({ step: 'pay', toPay: { cents: 5000 } })
    await post(`/${id}/check`, { pieces: [{ itemId: items[0], grade: 'NEW' }] })
    expect((await get<ReturnWindow>(`/${id}`)).row.money.words).toBe('Swapped')
  })
  it('🔴 Undo of the yes brings the two things together again: the buyer asked once', async () => {
    const { id, items, order } = await parcel('SHOPIFY', [M, GLOVES], {}, { status: 'REQUESTED', receivedAt: null, authorizedAt: null, arrivalFrom: null })
    const asked = await get<{ happens: Array<{ words: string }> }>(`/${id}/swap?itemId=${items[0]}&toProductId=jacket-L`)
    expect(asked.happens[0].words).toBe('The other thing gets a return of its own')
    const swap = await post(`/${id}/swap`, { itemId: items[0], toProductId: 'jacket-L', leaves: 'HERE' })
    expect(await inside(() => shop.db.return.count({ where: { orderId: order.id } }))).toBe(2)
    const undone = await post(`/${id}/swap/stop`)
    expect([swap.status, undone.status, undone.body.error]).toEqual([200, 200, undefined])
    const all = await inside(() => shop.db.return.findMany({ where: { orderId: order.id }, include: { items: true } }))
    expect(all.map((r) => [r.id, r.status, r.items.length])).toEqual([[id, 'REQUESTED', 2]])
  })
  it('🔴 goods that are in stock already are not taken apart: the swap says so', async () => {
    const { id, items } = await parcel('SHOPIFY', [M, GLOVES], {}, GRADED, NEW)
    const swap = await post(`/${id}/swap`, { itemId: items[0], toProductId: 'jacket-L', leaves: 'NOW', label: false, note: false })
    expect([swap.status, swap.body.error]).toEqual([409, expect.stringContaining('in stock already')])
  })
  it('🔴 the parcel of the new size was cancelled: the return waits for its money again', async () => {
    const { id, items } = await parcel('SHOPIFY', [M])
    const swap = await post(`/${id}/swap`, { itemId: items[0], toProductId: 'jacket-L', leaves: 'NOW', label: false, note: false })
    await post(`/${id}/check`, { pieces: [{ itemId: items[0], grade: 'NEW' }] })
    expect(await inToDo(id)).toBeNull()
    // In Outbound is not "sent" (21-19).
    expect((await get<ReturnWindow>(`/${id}`)).row.money.sub).toBe('size L is in Outbound')
    await inside(() => shop.db.order.update({ where: { id: swap.body.order.id }, data: { status: 'CANCELLED' } }))
    await inside(() => swapsTick())
    expect(await inToDo(id)).toMatchObject({ step: 'pay', toPay: { cents: 10000 } })
    expect((await history(id)).map((e) => e.words)).toContain('The swap was stopped')
  })
})

describe('the channel tells of a return that a person made by hand (09-3)', () => {
  const byHand = async (channel: string, lines: Line[]) => { const p = await parcel(channel, lines, {}, { channelReturnId: null }); return { ...p, number: p.order.number } }
  const returnsOf = (orderId: string) => inside(() => shop.db.return.findMany({ where: { orderId }, include: { items: true }, orderBy: { createdAt: 'asc' } }))
  it('🔴 eBay, Shopify, Amazon: the two are one, and what the person did stays', async () => {
    const e = await byHand('EBAY', [M])
    await inside(() => ingestEbayReturn({ returnId: 'eb-1', orderId: e.number, state: 'RETURN_REQUESTED', status: 'OPEN', creationInfo: { reason: 'DOES_NOT_FIT', item: { sku: 'TEST-JACKET-M', returnQuantity: 1 } } } as never))
    const s = await byHand('SHOPIFY', [M])
    await inside(() => ingestShopifyReturn({ id: 'gid://shopify/Return/sh-1', status: 'OPEN', createdAt: hours(1).toISOString(), returnLineItems: { nodes: [{ id: 'l1', quantity: 1, fulfillmentLineItem: { lineItem: { id: 'x', sku: 'TEST-JACKET-M' } } }] } }, s.number, 'shop'))
    const a = await byHand('AMAZON', [M])
    await inside(() => ingestAmazonReturnRow({ 'Order ID': a.number, 'Merchant SKU': 'TEST-JACKET-M', 'Return quantity': '1', 'Return request date': '2026-12-20', 'Amazon RMA ID': 'AM-1', 'Return request status': 'Approved' } as never, { isFba: false }))
    for (const [p, wanted] of [[e, 'eb-1'], [s, 'sh-1'], [a, 'AMZ-FBM-AM-1-TEST-JACKET-M']] as const) {
      const rows = await returnsOf(p.order.id)
      expect(rows.map((r) => [r.id, r.channelReturnId, r.status, r.items.length]), wanted).toEqual([[p.id, wanted, 'RECEIVED', 1]])
    }
  })
  it('🔴 another piece of the same order is a return of its own; and a closed one is not opened again beside it', async () => {
    const p = await byHand('EBAY', [{ ...M, back: 0 }, GLOVES])
    await inside(() => ingestEbayReturn({ returnId: 'eb-2', orderId: p.number, state: 'RETURN_REQUESTED', status: 'OPEN', creationInfo: { item: { sku: 'TEST-JACKET-M', returnQuantity: 1 } } } as never))
    expect((await returnsOf(p.order.id)).map((r) => r.channelReturnId)).toEqual(expect.arrayContaining([null, 'eb-2']))
    const q = await byHand('SHOPIFY', [M])
    await inside(() => shop.db.return.update({ where: { id: q.id }, data: { status: 'REQUESTED', receivedAt: null, authorizedAt: null } }))
    expect((await post(`/${q.id}/close`, { why: 'It was a mistake' })).status).toBe(200)
    expect((await post('/from-order', { orderId: q.order.id, items: [{ orderItemId: q.lines[0], quantity: 1 }] })).status).toBe(200)
    const again = await post(`/${q.id}/reopen`)
    expect([again.status, again.body.error]).toEqual([409, expect.stringContaining('another return')])
  })
})

describe('small things that a person stumbles over', () => {
  it('🔴 Undo of "I have said yes" on the page of the channel (09-13), and no label in the history when there is none (09-16)', async () => {
    const { id } = await parcel('ETSY', [M], {}, { status: 'REQUESTED', receivedAt: null, authorizedAt: null })
    const yes = await post(`/${id}/approve`, { done: true })
    expect((await http.send('POST', `${D}/${id}/decision/undo`, { stepId: yes.body.stepId })).status).toBe(200)
    expect(await shop.row(id)).toMatchObject({ status: 'REQUESTED', authorizedAt: null })
    const shopify = await parcel('SHOPIFY', [M], {}, { status: 'REQUESTED', receivedAt: null, authorizedAt: null, channelReturnId: 'sh-9' })
    await post(`/${shopify.id}/approve`, { done: true })
    expect((await history(shopify.id)).find((e) => e.words.startsWith('Agreed'))!.sub).toBeNull()
    await inside(() => shop.db.returnChannelStep.updateMany({ where: { returnId: shopify.id }, data: { createdAt: hours(1), doneAt: hours(1) } }))
    const late = await http.send('POST', `${D}/${shopify.id}/decision/undo`, {})
    expect(late.status).toBe(409)
  })
  it('🔴 a wrong grade in stock, too late for Undo: the words lead to Stock, not in a circle (09-14)', async () => {
    const { id } = await parcel('SHOPIFY', [M], {}, GRADED, NEW)
    const undo = await http.send('POST', `${D}/${id}/check/undo`, { checkId: (await shop.row(id)).inspectedAt!.toISOString() })
    expect([undo.status, undo.body.error]).toEqual([409, expect.stringContaining('Take it out in Stock')])
    expect((await get<ReturnWindow>(`/${id}`)).acts.check.held).toContain('in Stock')
  })
  it('🔴 "_" and "%" in a code stand for themselves (09-15)', async () => {
    const { id } = await parcel('SHOPIFY', [M], {}, { rmaNumber: 'TEST-CODE-1' })
    expect((await get<FindAnswer>('/find?code=TEST-CODE-1')).returns.map((r) => r.id)).toEqual([id])
    expect((await get<FindAnswer>('/find?code=TEST_CODE_1')).returns).toEqual([])
    expect((await get<FindAnswer>(`/find?code=${encodeURIComponent('%%%')}`)).returns).toEqual([])
    expect((await get<FindAnswer>('/find?code=TEST_JACKET_M')).product).toBeNull()
  })
  it('🔴 the note of the team stands at the table before the check, and a payment stands once in the history', async () => {
    const p = await parcel('SHOPIFY', [M, { ...GLOVES, back: 0 }])
    const made = await post('/from-order', { orderId: p.order.id, items: [{ orderItemId: p.lines[1], quantity: 1 }], here: true, note: 'Look at the left glove' })
    expect((await get<StationView>(`/${made.body.id}/station`)).teamNotes).toEqual(['Look at the left glove'])
    expect((await get<StationView>(`/${p.id}/station`)).teamNotes).toEqual([])
    const { id } = await parcel('EBAY', [M], {}, GRADED, NEW)
    await post(`/${id}/pay`, { expect: 10000 })
    expect((await history(id)).map((e) => e.words).filter((w) => /refund|paid/i.test(w))).toEqual(['€100.00 paid back'])
  })
  it('🔴 "Done today" names both grades (09-21)', async () => {
    const { id, items } = await parcel('SHOPIFY', [{ ...M, quantity: 2 }])
    await post(`/${id}/check`, { pieces: [{ itemId: items[0], pieces: 1, grade: 'NEW' }, { itemId: items[0], pieces: 1, grade: 'UNUSABLE', scrapReason: 'torn' }] })
    expect((await get<StationToday>('/today')).done.find((d) => d.id === id)!.words.split(' · ').sort()).toEqual(['1 New, Stock', '1 Not usable, Throw away'])
  })
  it('🔴 a claim that has no ground any more goes when we paid less (09-19)', async () => {
    const { id, items } = await parcel('AMAZON', [M])
    await post(`/${id}/check`, { pieces: [{ itemId: items[0], grade: 'DAMAGED' }] })
    const claims = () => inside(() => shop.db.returnClaim.count({ where: { returnId: id } }))
    expect(await claims()).toBe(1)
    await post(`/${id}/paid`, { cents: 5000 })
    expect(await claims()).toBe(0)
    await inside(() => shop.db.returnClaim.create({ data: { returnId: id, sourceKey: `SAFET:${id}`, kind: 'SAFET', cause: 'WORN', channel: 'AMAZON', currencyCode: 'EUR', quantity: 1 } as never }))
    await inside(() => findClaims())
    expect(await claims()).toBe(0)
  })
  it('🔴 "Mark only" of the old page on Amazon is a word of a person, not a proof (09-22)', async () => {
    const { id } = await parcel('AMAZON', [M], {}, { ...RETURNED, status: 'REFUNDED', refundStatus: 'REFUNDED' }, NEW)
    await inside(() => shop.db.refund.create({ data: { returnId: id, amountCents: 10000, currencyCode: 'EUR', kind: 'CASH', channel: 'AMAZON', channelStatus: 'POSTED', channelPostedAt: hours(2000), attempts: { create: [{ outcome: 'SKIPPED' }] } } as never }))
    expect((await get<ReturnWindow>(`/${id}`)).row.money.words).toBe('You said: paid')
  })
  it('🔴 a credit note number without an invoice: the page does not say that none is needed (09-17)', async () => {
    const { id } = await parcel('SHOPIFY', [M], {}, GRADED, NEW)
    expect((await get<ReturnWindow>(`/${id}`)).papers.creditNoteNeeded ?? '').not.toContain('no credit note is needed')
  })
})
