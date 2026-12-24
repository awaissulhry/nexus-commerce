/**
 * eBay returns come in (24 December 2026). What was wrong, each red before the repair: eBay refused every read (the
 * token went as `Bearer`; this API wants `IAF`), only the first 100 open returns were asked for, eBay's answer holds no
 * SKU and such a return was dropped, the order was looked up by the wrong number, a known return was never updated, and
 * a closed return counted as refunded also when no money went.
 *
 * Real SQL (PGlite, production schema); eBay is a mock at the gateway.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { inside, noQueue, PRODUCT, returnsShop } from '../../test-support/returns-app.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', () => noQueue(() => vi.fn()))
vi.mock('../credit-note.service.js', () => ({ assignCreditNoteNumber: vi.fn(async () => null) }))
vi.mock('../ebay-auth.service.js', () => ({ ebayAuthService: { getValidToken: async () => 'user-token' } }))
vi.mock('../connection-resolver.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), listActiveConnections: async () => [{ id: 'test-ebay', managedBy: 'oauth', ebaySignInName: null }] }))
const ebay = vi.hoisted(() => ({ calls: [] as Array<{ url: string; auth: unknown; headers: Record<string, string>; kind: string; connectionId: string }>, returns: [] as Array<Record<string, unknown>>, single: {} as Record<string, unknown> }))
vi.mock('../gateway/gateway.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  gatewayFetch: async (req: (typeof ebay.calls)[number]) => {
    ebay.calls.push(req)
    const url = new URL(req.url)
    if (url.pathname.endsWith('/search')) {
      const [offset, limit] = [Number(url.searchParams.get('offset')), Number(url.searchParams.get('limit'))]
      return new Response(JSON.stringify({ members: ebay.returns.slice(offset, offset + limit), paginationOutput: { totalEntries: ebay.returns.length, limit, offset } }))
    }
    const id = decodeURIComponent(url.pathname.split('/').pop()!)
    return ebay.single[id] ? new Response(JSON.stringify({ summary: ebay.single[id] })) : new Response('{}', { status: 404 })
  },
}))
const { ingestEbayReturn, mapEbayState, pollEbayReturns } = await import('./ingest.service.js')
const { refundableOn } = await import('../refunds/refundable.js')

let shop: Awaited<ReturnType<typeof returnsShop>>
let n = 0
/** A return as eBay's search answers it: no SKU, dates and texts in their own small objects. */
const member = (data: Record<string, unknown> = {}, item: Record<string, unknown> = {}) => ({
  returnId: `50${++n}`, state: 'RETURN_REQUESTED', status: 'RETURN_REQUESTED',
  creationInfo: { creationDate: { value: '2026-12-10T09:00:00.000Z' }, reason: 'WRONG_SIZE', comments: { content: 'Too tight at the arms' }, item: { itemId: '110', transactionId: 'T-1', returnQuantity: 1, ...item } },
  sellerTotalRefund: { estimatedRefundAmount: { value: 50, currency: 'EUR' } },
  ...data,
})
const byNumber = (channelReturnId: string) => inside(() => shop.db.return.findFirstOrThrow({ where: { channelReturnId }, include: { items: true, refunds: true } }))

beforeAll(async () => { database = await formulaDatabase(); shop = await returnsShop(database) }, 180_000)
afterAll(async () => { await database?.close() }, 60_000)
beforeEach(() => { ebay.calls.length = 0; ebay.returns = []; ebay.single = {} })

describe('the call', () => {
  it('🔴 goes through the gateway as a read, signed in with IAF, for the last 90 days, page by page', async () => {
    ebay.returns = Array.from({ length: 5 }, () => member())
    const result = await inside(() => pollEbayReturns({ pageSize: 2 }))
    expect(result).toMatchObject({ connectionsScanned: 1, read: 5, created: 5, failed: 0 })
    const searches = ebay.calls.filter((c) => c.url.includes('/search'))
    expect(searches.map((c) => new URL(c.url).searchParams.get('offset'))).toEqual(['0', '2', '4'])
    expect(searches[0]).toMatchObject({ kind: 'read', connectionId: 'test-ebay', auth: 'none', headers: { Authorization: 'IAF user-token' } })
    const query = new URL(searches[0].url).searchParams
    expect(query.get('role')).toBe('SELLER')
    expect(query.has('return_state')).toBe(false)
    expect(Math.round((Date.now() - new Date(query.get('creation_date_range_from')!).getTime()) / 86_400_000)).toBe(90)
    // Read again: nothing new, nothing written.
    expect(await inside(() => pollEbayReturns({ pageSize: 200 }))).toMatchObject({ created: 0, updated: 0, duplicate: 5 })
  })
})

describe('one return', () => {
  it('🔴 finds the order by eBay\'s order number; SKU and product come from the sold line; the buyer\'s words stay apart', async () => {
    const order = await shop.order({ items: { create: [{ sku: 'TEST-SKU', productId: PRODUCT, quantity: 1, price: '50.00', externalLineItemId: 'T-9' }, { sku: 'OTHER', quantity: 1, price: '1.00', externalLineItemId: 'T-8' }] } })
    const raw = member({ orderId: order.number, sellerResponseDue: { activityDue: 'SELLER_APPROVE_OR_DECLINE', respondByDate: { value: '2026-12-15T09:00:00.000Z' } } }, { transactionId: 'T-9' })
    expect(await inside(() => ingestEbayReturn(raw))).toMatchObject({ outcome: 'created' })
    expect(await byNumber(raw.returnId)).toMatchObject({
      orderId: order.id, marketplace: 'IT', status: 'REQUESTED', refundStatus: 'PENDING', refundCents: 5000, notes: null, buyerComment: 'Too tight at the arms', reason: 'wrong size',
      channelState: 'RETURN_REQUESTED', channelRespondBy: new Date('2026-12-15T09:00:00.000Z'), requestedAt: new Date('2026-12-10T09:00:00.000Z'),
      items: [{ sku: 'TEST-SKU', productId: PRODUCT, quantity: 1, orderItemId: expect.any(String) }], refunds: [],
    })
  })

  it('🔴 without the order number the sold line finds it; without any order the return still comes in', async () => {
    const order = await shop.order({ items: { create: [{ sku: 'TEST-SKU', productId: PRODUCT, quantity: 1, price: '50.00', externalLineItemId: 'T-LINE' }] } })
    const known = member({}, { transactionId: 'T-LINE' })
    await inside(() => ingestEbayReturn(known))
    expect((await byNumber(known.returnId)).orderId).toBe(order.id)
    const loose = member({}, { itemId: '4711', transactionId: 'T-NOWHERE' })
    expect(await inside(() => ingestEbayReturn(loose))).toMatchObject({ outcome: 'created' })
    expect(await byNumber(loose.returnId)).toMatchObject({ orderId: null, items: [{ sku: 'EBAY-ITEM-4711', productId: null }] })
  })

  it('🔴 a known return is brought up to date, forward only; a person\'s later step stays', async () => {
    const order = await shop.order()
    const raw = member({ orderId: order.number })
    await inside(() => ingestEbayReturn(raw))
    expect(await inside(() => ingestEbayReturn({ ...raw, state: 'ITEM_SHIPPED', status: 'ITEM_SHIPPED' }))).toMatchObject({ outcome: 'updated' })
    expect(await byNumber(raw.returnId)).toMatchObject({ status: 'IN_TRANSIT', inTransitAt: expect.any(Date) })
    await inside(() => ingestEbayReturn({ ...raw, state: 'ITEM_DELIVERED', status: 'ITEM_DELIVERED', lastModifiedDate: { value: '2026-12-14T08:00:00.000Z' } }))
    expect(await byNumber(raw.returnId)).toMatchObject({ status: 'RECEIVED', receivedAt: new Date('2026-12-14T08:00:00.000Z') })
    await inside(() => shop.db.return.updateMany({ where: { channelReturnId: raw.returnId }, data: { status: 'INSPECTING', inspectedAt: new Date() } }))
    await inside(() => ingestEbayReturn({ ...raw, state: 'ITEM_SHIPPED' }))
    expect(await byNumber(raw.returnId)).toMatchObject({ status: 'INSPECTING', channelState: 'ITEM_SHIPPED / RETURN_REQUESTED' })
  })

  it('🔴 a refund eBay shows makes it paid and counts for the cap of the order', async () => {
    const order = await shop.order()
    const raw = member({ orderId: order.number })
    await inside(() => ingestEbayReturn(raw))
    const done = { ...raw, state: 'CLOSED', status: 'CLOSED', sellerTotalRefund: { estimatedRefundAmount: { value: 50, currency: 'EUR' }, actualRefundAmount: { value: 48.5, currency: 'EUR' } } }
    await inside(() => ingestEbayReturn(done))
    expect(await byNumber(raw.returnId)).toMatchObject({ status: 'REFUNDED', refundStatus: 'REFUNDED', refundCents: 4850, refunds: [{ channelStatus: 'POSTED', amountCents: 4850, confirmedHow: 'EBAY_RETURN' }] })
    expect(await inside(() => refundableOn(order.id))).toMatchObject({ refundedCents: 4850, leftCents: 5150 })
    // Seen again: still one refund.
    await inside(() => ingestEbayReturn(done))
    expect((await byNumber(raw.returnId)).refunds).toHaveLength(1)
  })

  it('🔴 closed without a refund is not "refunded": an open one ends without money, an unknown one is left out', async () => {
    const raw = member({ orderId: (await shop.order()).number })
    await inside(() => ingestEbayReturn(raw))
    await inside(() => ingestEbayReturn({ ...raw, state: 'CLOSED', status: 'CLOSED' }))
    expect(await byNumber(raw.returnId)).toMatchObject({ status: 'REJECTED', refundStatus: 'PENDING', refundCents: null, refundedAt: null, channelState: 'CLOSED', refunds: [] })
    const never = member({ state: 'CLOSED', status: 'CLOSED' })
    await inside(() => ingestEbayReturn(never))
    expect(await inside(() => shop.db.return.count({ where: { channelReturnId: never.returnId } }))).toBe(0)
  })

  it('an open return older than the 90 days is asked for by its number', async () => {
    const raw = member({ orderId: (await shop.order({ channelConnectionId: null })).number })
    await inside(() => ingestEbayReturn(raw))
    await inside(() => shop.db.return.updateMany({ where: { channelReturnId: { not: raw.returnId } }, data: { status: 'REJECTED' } }))
    ebay.single[raw.returnId] = { ...raw, state: 'ITEM_SHIPPED' }
    expect(await inside(() => pollEbayReturns())).toMatchObject({ read: 1, updated: 1 })
    expect((await byNumber(raw.returnId)).status).toBe('IN_TRANSIT')
  })
})

it('eBay\'s words → our goods steps; a replacement on its way to the buyer is not a parcel to us', () => {
  expect(['RETURN_REQUESTED', 'ITEM_READY_TO_SHIP', 'ITEM_SHIPPED', 'ITEM_DELIVERED', 'CLOSED', 'RETURN_DECLINED', 'REPLACEMENT_SHIPPED', 'PARTIAL_REFUND_REQUESTED'].map((s) => mapEbayState(s)))
    .toEqual(['REQUESTED', 'AUTHORIZED', 'IN_TRANSIT', 'RECEIVED', 'CLOSED', 'REJECTED', 'REQUESTED', 'REQUESTED'])
})
