/**
 * Returns, the money (24 December 2026). What was wrong, each red before the repair:
 *
 *   1. A refund eBay did not answer (30 seconds, a broken line, a 5xx) was "failed" and was sent again: the buyer could
 *      be paid twice. Now it is "unknown"; before a new try Nexus reads the order at eBay. Found = paid, nothing is
 *      sent. Not readable = refused in words. The retry has the cap and the lock of a first try; `force` skips only
 *      the waiting time.
 *   2. An order Amazon does not ship itself, or an Etsy order: Nexus sends nothing and still wrote REFUNDED. Now it is
 *      an open job ("to be paid") with its page, closed by a person or by Amazon's own money record.
 *   3. A rejected return could be refunded. And the words sent to eBay were not on eBay's list.
 *
 * Real SQL (PGlite, production schema), real routes, the real publisher; eBay itself is a mock.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'
import { inside, noQueue, PERSON, returnsApp, returnsShop } from '../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => noQueue(() => vi.fn()))
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
const ebay = vi.hoisted(() => ({
  /** Every refund asked of eBay: the JSON body. */
  sent: [] as Array<{ url: string; body: any }>,
  answer: (() => { throw new Error('not set') }) as () => Response,
  /** What eBay's order says, or an error. */
  order: (() => ({ paymentSummary: { refunds: [] } })) as () => unknown,
  notes: [] as string[],
}))
vi.mock('../services/connection-resolver.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), tryResolveConnection: async () => ({ id: 'test-ebay' }) }))
vi.mock('../services/ebay-auth.service.js', () => ({ ebayAuthService: { getValidToken: async () => 'token' }, EbayAuthService: class {} }))
vi.mock('../services/cx/connectors/ebay/client.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ebayFetch: async (_id: string, url: string, opts: { body: string }) => { ebay.sent.push({ url, body: JSON.parse(opts.body) }); return ebay.answer() },
}))
vi.mock('../services/ebay-orders.service.js', () => ({ fetchEbayOrderById: async () => ebay.order() }))
vi.mock('../services/credit-note.service.js', () => ({ assignCreditNoteNumber: vi.fn(async (id: string) => { ebay.notes.push(id); return null }) }))

const { GatewayNoAnswer } = await import('../services/gateway/gateway.js')
const { EBAY_REFUND_REASONS, ebayRefundReason } = await import('../services/refunds/refund-publisher.service.js')
const { processRetryQueue, checkUnknownRefunds } = await import('../services/refunds/retry.service.js')
const { settleAmazonRefundsFromRecords } = await import('../services/refunds/settle-refund.service.js')
const { refundsPaidBefore } = await import('../services/refunds/paid-before.js')
const { listDueReturns } = await import('../services/return-policies/deadline-tracker.service.js')

const paid = (refundId = '900') => new Response(JSON.stringify({ refundId, refundStatus: 'PENDING' }), { status: 200 })
const timeout = () => { throw new GatewayNoAnswer('EBAY', 'issueRefund', 'timeout', 'The operation was aborted due to timeout') }
const shows = (refunds: Array<Record<string, unknown>>) => () => ({ paymentSummary: { refunds } })
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000)

let app: FastifyInstance
let http: Awaited<ReturnType<typeof returnsApp>>
let shop: Awaited<ReturnType<typeof returnsShop>>
const refund = (id: string, refundCents: number, extra: Record<string, unknown> = {}) => http.send('POST', `/fulfillment/returns/${id}/refund`, { refundCents, ...extra })
const retry = (id: string) => http.send('POST', `/fulfillment/returns/${id}/refund/retry`, { force: true })
const events = (returnId: string) => inside(async () => (await shop.db.eventOutbox.findMany({ where: { type: 'refund.issued' } })).map((e) => e.payload as { returnId: string; outcome: string }).filter((p) => p.returnId === returnId).map((p) => p.outcome))
/** The try was made `minutes` ago (its own answer took no time). */
const older = (returnId: string, minutes: number) => inside(async () => {
  await shop.db.refundAttempt.updateMany({ where: { refund: { returnId } }, data: { attemptedAt: minutesAgo(minutes), durationMs: 0 } })
  await shop.db.refund.updateMany({ where: { returnId }, data: { createdAt: minutesAgo(minutes) } })
})

beforeAll(async () => {
  database = await formulaDatabase()
  shop = await returnsShop(database)
  http = await returnsApp()
  app = http.app
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)
beforeEach(() => { ebay.sent.length = 0; ebay.notes.length = 0; ebay.answer = () => paid(); ebay.order = shows([]) })

describe('a refund eBay did not answer', () => {
  it('🔴 is "unknown", not "failed": not refunded, not sent again by the refund button', async () => {
    const id = await shop.ret(await shop.order())
    ebay.answer = timeout
    const first = await refund(id, 5000)
    expect(first).toMatchObject({ status: 502, body: { channelOutcome: 'UNKNOWN', money: 'unknown', error: 'eBay did not answer clearly. The money may be paid. Check the order on eBay before you send it again.' } })
    expect(await shop.row(id)).toMatchObject({ status: 'RECEIVED', refundStatus: 'CHANNEL_UNKNOWN', refundedAt: null, refunds: [{ channelStatus: 'UNKNOWN', amountCents: 5000 }] })
    expect(await events(id)).toEqual([])
    ebay.answer = () => paid()
    expect(await refund(id, 5000)).toMatchObject({ status: 409, body: { code: 'REFUND_UNKNOWN' } })
    expect(ebay.sent).toHaveLength(1)
  })

  it.each([502, 503, 500])('🔴 an eBay answer %s is "unknown" too; a 4xx is a clear no', async (status) => {
    const id = await shop.ret(await shop.order())
    ebay.answer = () => new Response('{}', { status })
    expect((await refund(id, 1000)).body).toMatchObject({ channelOutcome: 'UNKNOWN' })
    const no = await shop.ret(await shop.order())
    ebay.answer = () => new Response(JSON.stringify({ errors: [{ message: 'Refund window closed' }] }), { status: 400 })
    expect((await refund(no, 1000)).body).toMatchObject({ channelOutcome: 'FAILED', money: 'failed', channelError: 'eBay rejected refund: Refund window closed' })
  })

  it('🔴 the next try finds the refund at eBay: confirmed as paid, nothing is sent', async () => {
    const id = await shop.ret(await shop.order())
    ebay.answer = timeout
    await refund(id, 4000)
    await older(id, 40)
    ebay.answer = () => paid('second')
    ebay.order = shows([
      { refundId: 'old', amount: { value: '40.00', currency: 'EUR' }, refundDate: minutesAgo(600).toISOString(), refundStatus: 'REFUNDED' },
      { refundId: '777', amount: { value: '40.00', currency: 'EUR' }, refundDate: minutesAgo(39).toISOString(), refundStatus: 'PENDING' },
    ])
    const again = await retry(id)
    expect(again).toMatchObject({ status: 200, body: { outcome: 'CONFIRMED', channelRefundId: '777' } })
    expect(ebay.sent).toHaveLength(1)
    expect(await shop.row(id)).toMatchObject({ status: 'REFUNDED', refundStatus: 'REFUNDED', channelRefundId: '777', refunds: [{ channelStatus: 'POSTED', channelRefundId: '777', confirmedHow: 'EBAY_ORDER', amountCents: 4000 }] })
    expect(await events(id)).toEqual(['SKIPPED'])
    expect(ebay.notes).toHaveLength(1)
  })

  it('🔴 eBay cannot be read: refused with words a person understands, nothing is sent — also by the hourly job', async () => {
    const id = await shop.ret(await shop.order())
    ebay.answer = timeout
    await refund(id, 3000)
    await older(id, 60)
    ebay.answer = () => paid()
    ebay.order = () => { throw Object.assign(new Error('x'), { reason: 'transport' }) }
    expect(await retry(id)).toMatchObject({ status: 409, body: { outcome: 'REFUSED', code: 'CHECK_CHANNEL', error: 'eBay did not answer the first time. Check the order on eBay before you send it again.' } })
    const sweep = await inside(() => processRetryQueue())
    expect(sweep.succeeded).toBe(0)
    expect(ebay.sent).toHaveLength(1)
    expect((await shop.row(id)).refunds).toMatchObject([{ channelStatus: 'UNKNOWN' }])
  })

  it('eBay does not show it yet: wait, nothing is sent; after the wait it is sent once more, by the same door', async () => {
    const id = await shop.ret(await shop.order())
    ebay.answer = timeout
    await refund(id, 2000)
    ebay.answer = () => paid('fresh')
    expect(await retry(id)).toMatchObject({ status: 409, body: { outcome: 'REFUSED', code: 'TOO_SOON', tryAgainAt: expect.any(String) } })
    expect(ebay.sent).toHaveLength(1)
    await older(id, 16)
    expect(await retry(id)).toMatchObject({ status: 200, body: { outcome: 'OK', channelRefundId: 'fresh' } })
    expect(ebay.sent).toHaveLength(2)
    expect((await shop.row(id)).refunds).toMatchObject([{ channelStatus: 'FAILED', channelError: 'eBay shows no refund for this try. No money moved.' }, { channelStatus: 'POSTED', channelRefundId: 'fresh' }])
  })

  it('"check" only looks: it confirms a refund it finds and never sends one; the returns read does the same by itself', async () => {
    const [a, b] = [await shop.ret(await shop.order()), await shop.ret(await shop.order())]
    ebay.answer = timeout
    await refund(a, 1100)
    await refund(b, 1200)
    for (const id of [a, b]) await older(id, 30)
    ebay.answer = () => paid()
    expect(await http.send('POST', `/fulfillment/returns/${a}/refund/check`)).toMatchObject({ status: 200, body: { channelOutcome: 'NOT_FOUND', money: 'unknown' } })
    ebay.order = shows([{ refundId: '12', amount: { value: '12.00', currency: 'EUR' }, refundDate: minutesAgo(29).toISOString() }])
    await inside(() => checkUnknownRefunds())
    expect((await shop.row(b)).refundStatus).toBe('REFUNDED')
    expect((await shop.row(a)).refundStatus).toBe('CHANNEL_UNKNOWN')
    expect(ebay.sent).toHaveLength(2)
  })

  it('a send that died without an answer (the process stopped) becomes "unknown", never a new try by itself', async () => {
    const id = await shop.ret(await shop.order(), { refundCents: 900 })
    await inside(() => shop.db.refund.create({ data: { returnId: id, amountCents: 900, channel: 'EBAY', channelStatus: 'PENDING', createdAt: minutesAgo(10) } as never }))
    expect(await refund(id, 900)).toMatchObject({ status: 409, body: { code: 'REFUND_UNKNOWN' } })
    expect((await shop.row(id)).refundStatus).toBe('CHANNEL_UNKNOWN')
    expect(ebay.sent).toEqual([])
  })
})

describe('every try has the same guards', () => {
  it('🔴 a retry cannot pass the cap, whatever `force` says', async () => {
    const order = await shop.order()
    const [failing, other] = [await shop.ret(order), await shop.ret(order)]
    ebay.answer = () => new Response(JSON.stringify({ errors: [{ message: 'Try later' }] }), { status: 400 })
    await refund(failing, 6000)
    ebay.answer = () => paid()
    expect((await refund(other, 6000)).status).toBe(200)
    expect(await retry(failing)).toMatchObject({ status: 409, body: { outcome: 'REFUSED', code: 'OVER_REFUNDABLE' } })
    expect(ebay.sent).toHaveLength(2)
  })

  it('🔴 a retry of a return whose refund is paid is refused (`force` skipped that before)', async () => {
    const id = await shop.ret(await shop.order())
    await refund(id, 1000)
    expect((await retry(id)).body).toMatchObject({ outcome: 'SKIPPED', reason: 'not_failed' })
    expect(ebay.sent).toHaveLength(1)
  })

  it('🔴 a rejected return is not refunded; a refund before the goods are here goes out and says so', async () => {
    const rejected = await shop.ret(await shop.order(), { status: 'REJECTED', receivedAt: null })
    expect(await refund(rejected, 1000)).toMatchObject({ status: 409, body: { code: 'RETURN_REJECTED' } })
    const early = await shop.ret(await shop.order(), { status: 'REQUESTED', receivedAt: null })
    expect((await refund(early, 1000)).body).toMatchObject({ channelOutcome: 'OK', beforeGoods: true, money: 'paid', goods: 'approved' })
    const here = await shop.ret(await shop.order())
    expect((await refund(here, 1000)).body).toMatchObject({ beforeGoods: false, goods: 'arrived' })
    expect(ebay.sent).toHaveLength(2)
  })

  it('🔴 money eBay shows as refunded counts for the cap, also when Nexus never knew it', async () => {
    const id = await shop.ret(await shop.order())
    ebay.order = shows([{ refundId: '5', amount: { value: '80.00', currency: 'EUR' }, refundDate: minutesAgo(5000).toISOString() }])
    expect(await refund(id, 3000)).toMatchObject({ status: 400, body: { code: 'OVER_REFUNDABLE', refundableCents: 2000 } })
    expect(ebay.sent).toEqual([])
    const recorded = await shop.order()
    await inside(() => shop.db.financialTransaction.create({ data: { orderId: recorded.id, transactionType: 'Refund', transactionDate: new Date(), amount: '-70.00', currencyCode: 'EUR', grossRevenue: '-70.00', netRevenue: '-70.00', status: 'Completed' } as never }))
    ebay.order = shows([])
    expect(await refund(await shop.ret(recorded), 3001)).toMatchObject({ status: 400, body: { refundableCents: 3000 } })
  })

  it('🔴 the reason sent to eBay is always one of eBay\'s words, and our own notes never go to the buyer', async () => {
    for (const text of [null, 'Too small', 'damaged zip', 'NOT_AS_DESCRIBED', 'never arrived', 'change of mind', 'ORDER_NOT_RECEIVED', 'defective']) expect(EBAY_REFUND_REASONS).toContain(ebayRefundReason(text))
    expect([ebayRefundReason('damaged zip'), ebayRefundReason('never arrived'), ebayRefundReason('Too small')]).toEqual(['ITEM_NOT_AS_DESCRIBED', 'ITEM_NOT_RECEIVED', 'BUYER_RETURN'])
    await refund(await shop.ret(await shop.order(), { reason: 'too small', notes: 'Buyer is difficult' }), 1000)
    expect(ebay.sent[0].body).toEqual({ reasonForRefund: 'BUYER_RETURN', comment: 'Refund issued via Nexus Commerce', orderLevelRefundAmount: { value: '10.00', currency: 'EUR' } })
  })
})

describe('to be paid on the channel', () => {
  const amazon = () => shop.order({ channel: 'AMAZON', fulfillmentMethod: 'FBM' })

  it('🔴 Amazon, we ship: not refunded, in its queue and the deadline list, with its page, until a person has paid it', async () => {
    const order = await amazon()
    const id = await shop.ret(order, { status: 'INSPECTING', inspectedAt: new Date() })
    const asked = await refund(id, 4500)
    const page = { url: `https://sellercentral-europe.amazon.com/orders-v3/order/${order.number}`, label: 'Open in Seller Central' }
    expect(asked).toMatchObject({ status: 200, body: { channelOutcome: 'OK_MANUAL_REQUIRED', money: 'to_be_paid', status: 'INSPECTING', refundStatus: 'CHANNEL_MANUAL', refundedAt: null, moneyPage: page } })
    expect(await events(id)).toEqual([])
    expect(ebay.notes).toEqual([])
    const queue = await http.get('/fulfillment/returns?queue=pay-on-channel')
    expect(queue.body.items.map((r: { id: string }) => r.id)).toContain(id)
    expect((await inside(() => listDueReturns())).map((r) => r.id)).toContain(id)
    // Opened again later: the link is still there.
    expect((await http.get(`/fulfillment/returns/${id}/full`)).body.return).toMatchObject({ money: 'to_be_paid', moneyPage: page })
    // A second refund is refused; it waits.
    expect(await refund(id, 4500)).toMatchObject({ status: 409, body: { code: 'REFUND_TO_BE_PAID' } })

    const done = await http.send('POST', `/fulfillment/returns/${id}/refund/confirm-paid`, { amountCents: 4400, reference: 'TEST-REF' })
    expect(done).toMatchObject({ status: 200, body: { status: 'REFUNDED', money: 'paid', alreadyPaid: false } })
    expect((await shop.row(id)).refunds).toMatchObject([{ channelStatus: 'POSTED', confirmedHow: 'PERSON', confirmedBy: PERSON.id, confirmedAt: expect.any(Date), amountCents: 4400, channelRefundId: 'TEST-REF' }])
    expect(ebay.notes).toHaveLength(1)
    expect(await events(id)).toEqual(['SKIPPED'])
    expect((await http.get(`/fulfillment/returns/${id}/full`)).body.refunds.items[0]).toMatchObject({ actorName: PERSON.name, confirmedByName: PERSON.name })
    expect((await inside(() => listDueReturns())).map((r) => r.id)).not.toContain(id)
    // Pressed twice: once.
    expect((await http.send('POST', `/fulfillment/returns/${id}/refund/confirm-paid`, {})).body).toMatchObject({ alreadyPaid: true })
    expect((await shop.row(id)).refunds).toHaveLength(1)
  })

  it('🔴 Etsy: the same; "Mark only" on a refund that waits means "I have paid it"', async () => {
    const order = await shop.order({ channel: 'ETSY' })
    const id = await shop.ret(order)
    expect((await refund(id, 2500)).body).toMatchObject({ channelOutcome: 'NOT_IMPLEMENTED', money: 'to_be_paid', status: 'RECEIVED', moneyPage: { label: 'Open on Etsy' } })
    expect((await refund(id, 2500, { skipChannelPush: true })).body).toMatchObject({ money: 'paid', status: 'REFUNDED' })
    expect((await shop.row(id)).refunds).toMatchObject([{ channelStatus: 'POSTED', amountCents: 2500 }])
  })

  it('🔴 Amazon\'s own money record closes it: one record, one refund, and never a record from before the buyer asked', async () => {
    const order = await amazon()
    const [first, second] = [await shop.ret(order), await shop.ret(order)]
    await refund(first, 2000)
    await refund(second, 3000)
    const record = (daysAgo: number) => inside(() => shop.db.financialTransaction.create({ data: { orderId: order.id, transactionType: 'Refund', transactionDate: new Date(Date.now() - daysAgo * 86_400_000), amount: '-16.39', currencyCode: 'EUR', grossRevenue: '-16.39', netRevenue: '-16.39', status: 'Completed' } as never }))
    await record(30)
    expect(await inside(() => settleAmazonRefundsFromRecords())).toMatchObject({ settled: 0 })
    await record(0)
    expect(await inside(() => settleAmazonRefundsFromRecords())).toMatchObject({ settled: 1 })
    expect(await inside(() => settleAmazonRefundsFromRecords())).toMatchObject({ settled: 0 })
    expect((await shop.row(first)).refunds).toMatchObject([{ channelStatus: 'POSTED', confirmedHow: 'AMAZON_RECORD', confirmedBy: null, amountCents: 2000 }])
    expect((await shop.row(second)).refunds).toMatchObject([{ channelStatus: 'MANUAL_REQUIRED' }])
  })

  it('🔴 a refund of before, called refunded without a proof: Amazon\'s record closes it with its day, it takes no number of today, and stands on the accountant\'s list; a new one takes its number', async () => {
    const day = (n: number) => new Date(Date.now() - n * 86_400_000)
    const [oldOrder, newOrder] = [await amazon(), await amazon()]
    // As the version before wrote it: the return REFUNDED at once, the refund still "to be paid".
    const old = await shop.ret(oldOrder, { status: 'REFUNDED', refundStatus: 'REFUNDED', refundedAt: day(80), refundCents: 2000, requestedAt: day(90), createdAt: day(90) })
    const { id: oldRefund } = await inside(() => shop.db.refund.create({ data: { returnId: old, amountCents: 2000, channel: 'AMAZON', channelStatus: 'MANUAL_REQUIRED', createdAt: day(80) } as never }))
    const fresh = await shop.ret(newOrder)
    await refund(fresh, 3000)
    const record = (orderId: string, daysAgo: number, amount: string) => inside(() => shop.db.financialTransaction.create({ data: { orderId, transactionType: 'Refund', transactionDate: day(daysAgo), amount, currencyCode: 'EUR', grossRevenue: amount, netRevenue: amount, status: 'Completed' } as never }))
    await record(oldOrder.id, 79, '-16.39'); await record(newOrder.id, 0, '-24.59')
    ebay.notes.length = 0
    expect(await inside(() => settleAmazonRefundsFromRecords())).toMatchObject({ settled: 2 })
    const freshRefund = (await shop.row(fresh)).refunds[0].id
    await vi.waitFor(() => expect(ebay.notes).toEqual([freshRefund]))
    const [closed] = (await shop.row(old)).refunds
    expect(closed).toMatchObject({ id: oldRefund, channelStatus: 'POSTED', confirmedHow: 'AMAZON_RECORD', amountCents: 2000 })
    expect(closed.channelPostedAt!.toISOString().slice(0, 10)).toBe(day(79).toISOString().slice(0, 10))
    const list = () => inside(() => refundsPaidBefore())
    expect(await list()).toMatchObject([{ refundId: oldRefund, orderNumber: oldOrder.number, amountCents: 2000, amazonCents: 1639, currencyCode: 'EUR' }])
    expect(await inside(() => refundsPaidBefore({ from: day(10), to: day(0) }))).toEqual([])
    // A person took the number: it leaves the list.
    await inside(() => shop.db.creditNote.create({ data: { refundId: oldRefund, issuer: 'TEST', fiscalYear: 2026, sequenceNumber: 1, creditNoteNumber: 'NC-00001/2026', amountCents: 2000, currencyCode: 'EUR' } as never }))
    expect(await list()).toEqual([])
  })

  it('a return Nexus called REFUNDED without money before the repair says "to be paid" and can be closed', async () => {
    const id = await shop.ret(await amazon(), { status: 'REFUNDED', refundStatus: 'REFUNDED', refundedAt: new Date(), refundCents: 1000 })
    await inside(() => shop.db.refund.create({ data: { returnId: id, amountCents: 1000, channel: 'AMAZON', channelStatus: 'MANUAL_REQUIRED' } as never }))
    expect((await http.get(`/fulfillment/returns/${id}`)).body).toMatchObject({ status: 'REFUNDED', money: 'to_be_paid', due: { job: 'refund' } })
    expect((await http.send('POST', `/fulfillment/returns/${id}/refund/confirm-paid`, {})).body.money).toBe('paid')
  })

  it('an order Amazon ships is refused (Amazon pays its buyer); nothing waits; a confirm without a refund is refused', async () => {
    const id = await shop.ret(await shop.order({ channel: 'AMAZON', fulfillmentMethod: 'FBA' }), { isFbaReturn: true })
    expect(await refund(id, 1000)).toMatchObject({ status: 409, body: { code: 'AMAZON_REFUNDS' } })
    expect((await http.get(`/fulfillment/returns/${id}`)).body).toMatchObject({ money: 'none', due: null })
    expect(await http.send('POST', `/fulfillment/returns/${await shop.ret(await amazon())}/refund/confirm-paid`, {})).toMatchObject({ status: 409, body: { code: 'NOTHING_TO_CONFIRM' } })
  })

  it('a confirmed amount above what the order has left is refused', async () => {
    const id = await shop.ret(await amazon())
    await refund(id, 5000)
    expect(await http.send('POST', `/fulfillment/returns/${id}/refund/confirm-paid`, { amountCents: 10001 })).toMatchObject({ status: 400, body: { code: 'OVER_REFUNDABLE', refundableCents: 10000 } })
    expect((await shop.row(id)).refunds).toMatchObject([{ channelStatus: 'MANUAL_REQUIRED', amountCents: 5000 }])
  })
})
