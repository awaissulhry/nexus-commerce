/**
 * The seller's cancel on eBay (Post-Order API) and what Nexus does with each answer, on real SQL (PGlite, production schema
 * and policies) and the real cancel service. The wire is a spy: nothing is ever sent.
 *
 *   eBay is asked FIRST. Cancelled there → cancelled here, stock back. Refused, not done yet, no clear answer → nothing
 *   changes here, and the person reads why. No order is ever asked twice.
 *
 * Until 2026-12-24 Nexus cancelled first, then called an address eBay does not have: the buyer's order stayed open on eBay
 * while Nexus had put its stock back.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})
type Call = { method: string; url: string; headers: Record<string, string>; kind: string; auth?: unknown; body: Record<string, unknown> | null; maxTransientRetries?: number }
const wire = vi.hoisted(() => ({ calls: [] as unknown[], post: null as null | (() => unknown), state: null as null | (() => unknown), order: null as null | (() => unknown), token: null as null | (() => string), cleaned: [] as string[] }))
vi.mock('../gateway/gateway.js', async (original) => ({
  ...(await original<object>()),
  gatewayFetch: vi.fn(async (request: { method: string; body?: string | null }) => {
    wire.calls.push({ ...request, body: request.body ? JSON.parse(request.body) : null })
    return request.method === 'POST' ? wire.post!() : wire.state!()
  }),
}))
vi.mock('../ebay-auth.service.js', () => { const ebayAuthService = { getValidToken: async () => wire.token!() }; return { ebayAuthService, EbayAuthService: class { getValidToken = ebayAuthService.getValidToken } } })
vi.mock('../ebay-orders.service.js', async (original) => ({ ...(await original<object>()), fetchEbayOrderById: vi.fn(async () => wire.order!()) }))
vi.mock('../connection-resolver.service.js', async (original) => ({ ...(await original<object>()), resolveConnection: vi.fn(async () => ({ id: 'conn-ebay' })) }))
vi.mock('./index.js', async (original) => { const real = await original<typeof import('./index.js')>(); return { ...real, handleOrderCancelled: vi.fn(async (id: string) => { wire.cleaned.push(id); return real.handleOrderCancelled(id) }) } })

import { GatewayNoAnswer, GatewayRefusal } from '../gateway/gateway.js'
import { answerNotSure, cancelInfoOf, cancelOrder } from './cancel-order.service.js'
import { mapReasonToEbay } from './ebay-cancel-reason.js'
import { __test } from './ebay-cancel.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const log = { warn: () => {}, error: () => {} }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const BUYER = 'The buyer asked to cancel'
let n = 0
const order = () => inside(async () => (await database.client.order.create({ data: { channel: 'EBAY', marketplace: 'EBAY-GLOBAL', status: 'PROCESSING', channelOrderId: `27-00000-${++n}`, totalPrice: '10.00', customerName: 'test_rider', customerEmail: 'x@buyer.ebay.invalid', shippingAddress: {} } as never })).id)
const press = (id: string, reason = BUYER) => inside(() => cancelOrder(id, reason, log))
const statusOf = async (id: string) => (await inside(() => database.client.order.findUniqueOrThrow({ where: { id } }))).status
const posts = () => (wire.calls as Call[]).filter((call) => call.method === 'POST')
const tries = (id: string) => inside(() => database.client.channelCancel.findMany({ where: { orderId: id }, orderBy: { askedAt: 'asc' } }))
/** What the doors of the parcel read. */
const stops = async (id: string) => (await inside(() => database.client.order.findUniqueOrThrow({ where: { id }, select: { cancelOpen: true } }))).cancelOpen
/** Nothing moved in Nexus. */
const untouched = async (id: string) => { expect(await statusOf(id)).toBe('PROCESSING'); expect(wire.cleaned).not.toContain(id) }

beforeAll(async () => { database = await formulaDatabase(); __test.waits = [0, 0] }, 180_000)
beforeEach(() => {
  vi.unstubAllEnvs()
  vi.stubEnv('NEXUS_ENABLE_EBAY_ORDER_CANCEL', 'true')
  wire.calls.length = 0
  wire.cleaned.length = 0
  wire.token = () => 'token-1'
  wire.order = () => ({ orderId: '27-00000-1', legacyOrderId: '27-00000-1-legacy', orderPaymentStatus: 'PAID', orderFulfillmentStatus: 'NOT_STARTED', cancelStatus: { cancelState: 'NONE_REQUESTED' }, paymentSummary: { payments: [{ paymentDate: '2027-01-02T10:00:00.000Z' }] } })
  wire.post = () => json(200, { cancelId: '5000012345' })
  wire.state = () => json(200, { cancelDetail: { cancelId: '5000012345', cancelState: 'CLOSED', cancelStatus: 'CANCEL_CLOSED_WITH_REFUND' } })
})
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)

describe('what eBay gets', () => {
  it('the Post-Order address with its own sign-in word, the old order number, paid with its date, and the reason; as an action that is never repeated', async () => {
    await press(await order())
    expect(posts()).toEqual([expect.objectContaining({
      url: 'https://api.ebay.com/post-order/v2/cancellation', kind: 'action', auth: 'none', maxTransientRetries: 0, max429Retries: 0,
      headers: expect.objectContaining({ Authorization: 'IAF token-1' }),
      body: { legacyOrderId: '27-00000-1-legacy', cancelReason: 'BUYER_ASKED_CANCEL', buyerPaid: true, buyerPaidDate: { value: '2027-01-02T10:00:00.000Z' } },
    })])
    expect((wire.calls as Call[])[1]).toMatchObject({ method: 'GET', url: 'https://api.ebay.com/post-order/v2/cancellation/5000012345' })
  })

  it('an order nobody paid says so, without a date', async () => {
    wire.order = () => ({ orderId: '27-9', orderPaymentStatus: 'PENDING', cancelStatus: { cancelState: 'NONE_REQUESTED' } })
    await press(await order(), 'The buyer has not paid')
    expect(posts()[0].body).toEqual({ legacyOrderId: '27-9', cancelReason: 'ORDER_UNPAID', buyerPaid: false })
  })

  it('a wrong address has its own word: eBay took the old one away from sellers', () => {
    expect(mapReasonToEbay('Wrong address')).toBe('ADDRESS_ISSUES')
    expect(['The buyer asked to cancel', 'It is out of stock', 'The buyer has not paid', 'Cancelled by operator'].map(mapReasonToEbay)).toEqual(['BUYER_ASKED_CANCEL', 'OUT_OF_STOCK_OR_CANNOT_FULFILL', 'ORDER_UNPAID', null])
  })
})

describe('what Nexus does with the answer', () => {
  it('cancelled there: cancelled here, the stock goes back, and the cancel id is kept', async () => {
    const id = await order()
    const answer = await press(id)
    expect(answer).toMatchObject({ status: 200, body: { channelPushbackPending: false, channelAck: { ok: true, dryRun: false, ackRef: '5000012345' } } })
    expect([await statusOf(id), wire.cleaned]).toEqual(['CANCELLED', [id]])
    expect(await tries(id)).toEqual([expect.objectContaining({ state: 'CANCELLED', reason: BUYER, channelReason: 'BUYER_ASKED_CANCEL', channelRef: '5000012345', openOrderId: null })])
    expect(await stops(id)).toBeNull()
  })

  it.each([
    ['refused with words', () => json(400, { error: [{ errorId: 1616, longMessage: { value: 'The order has already shipped.' } }] }), /eBay refused the cancel: The order has already shipped\. Nothing was cancelled\./],
    ['not eligible, in a good answer', () => json(200, { orderEligibilityResult: { eligible: false, failureReason: ['ALREADY_SHIPPED'] } }), /eBay refused the cancel: ALREADY_SHIPPED/],
    ['not sent at all: the account needs a sign-in', () => { throw new GatewayRefusal('held', 'ACCOUNT_NEEDS_SIGNIN', 'The account "Test" needs a new sign-in.', 409) }, /needs a new sign-in/],
  ])('%s: nothing changes here, and the person may try again', async (_name, post, words) => {
    const id = await order()
    wire.post = post
    const answer = await press(id)
    expect(answer).toMatchObject({ status: 409, body: { code: 'EBAY_REFUSED', error: expect.stringMatching(words) } })
    await untouched(id)
    // The parcel may go again, and the refused try stays beside the next one, with eBay's words.
    expect(await stops(id)).toBeNull()
    wire.post = () => json(200, { cancelId: '5000012345' })
    expect((await press(id, 'Wrong address')).status).toBe(200)
    expect((await tries(id)).map((t) => [t.state, t.reason, words.test(t.channelWords ?? '')])).toEqual([['REFUSED', BUYER, true], ['CANCELLED', 'Wrong address', false]])
  })

  it.each([
    ['a time-out', () => { throw new GatewayNoAnswer('EBAY', 'cancellation.create', 'timeout', 'timed out') }],
    ['a fault of eBay', () => json(503, {})],
    ['an answer without a number and without a reason', () => json(200, {})],
  ])('%s: "not sure", nothing changes here, and no second press sends a second cancel', async (_name, post) => {
    const id = await order()
    wire.post = post
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'EBAY_NOT_SURE', error: expect.stringMatching(/Not sure.*Look at the order on eBay/) } })
    await untouched(id)
    expect(await stops(id)).toBe('NOT_SURE')
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'EBAY_NOT_SURE' } })
    expect(posts()).toHaveLength(1)
    await untouched(id)
    // eBay shows it as cancelled later: the next press only finishes Nexus.
    wire.order = () => ({ orderId: '27', cancelStatus: { cancelState: 'CANCELED', cancelRequests: [{ cancelRequestId: '77' }] } })
    expect((await press(id)).status).toBe(200)
    expect([posts().length, await statusOf(id), await stops(id)]).toEqual([1, 'CANCELLED', null])
  })

  it('eBay has it, but it is not done yet: that is not "cancelled"', async () => {
    const id = await order()
    wire.state = () => json(200, { cancelDetail: { cancelState: 'REFUND_PENDING', cancelStatus: 'CANCEL_PENDING' } })
    expect(await press(id)).toMatchObject({ status: 202, body: { asked: true, code: 'EBAY_ASKED', words: expect.stringMatching(/not done yet/) } })
    await untouched(id)
    expect(await stops(id)).toBe('ASKED')
    wire.order = () => ({ orderId: '27', cancelStatus: { cancelState: 'IN_PROGRESS' } })
    expect(await press(id)).toMatchObject({ status: 202, body: { code: 'EBAY_ASKED' } })
    expect(posts()).toHaveLength(1)
  })

  it('the state cannot be read: asked, not done yet, never "cancelled"', async () => {
    const id = await order()
    wire.state = () => { throw new GatewayNoAnswer('EBAY', 'cancellation.get', 'network', 'reset') }
    expect(await press(id)).toMatchObject({ status: 202, body: { code: 'EBAY_ASKED' } })
    await untouched(id)
  })

  it('the buyer pressed Cancel on eBay and waits for the shop: their request is approved, no second one is made', async () => {
    const id = await order()
    wire.order = () => ({ orderId: '27', legacyOrderId: '27-L', cancelStatus: { cancelState: 'IN_PROGRESS', cancelRequests: [{ cancelRequestId: '6000', cancelInitiator: 'BUYER', cancelRequestState: 'REQUESTED' }] } })
    wire.post = () => new Response(null, { status: 204 })
    expect((await press(id)).status).toBe(200)
    expect(posts().map((call) => [call.url, call.body])).toEqual([['https://api.ebay.com/post-order/v2/cancellation/6000/approve', null]])
    expect([await statusOf(id), (await tries(id))[0].channelRef]).toEqual(['CANCELLED', '6000'])
  })

  it('the sign-in of the account broke before anything left: that is "not asked", never "not sure"', async () => {
    const id = await order()
    wire.token = () => { throw new Error('refresh_failed') }
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'EBAY_REFUSED', error: expect.stringMatching(/eBay was not asked: the sign-in/) } })
    expect([posts(), await stops(id)]).toEqual([[], null])
    await untouched(id)
  })

  it('a label is being bought at this moment: eBay is not asked', async () => {
    const id = await order()
    await inside(() => database.client.shipment.create({ data: { orderId: id, status: 'PACKED', labelAttemptId: 'try-1', labelAttemptAt: new Date() } as never }))
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'LABEL_BUYING', error: expect.stringMatching(/label is being bought/) } })
    expect([posts(), await tries(id)]).toEqual([[], []])
    await untouched(id)
  })

  it('cancelled on eBay before anybody pressed: nothing is asked again', async () => {
    const id = await order()
    wire.order = () => ({ orderId: '27', cancelStatus: { cancelState: 'CANCELED' } })
    expect((await press(id)).status).toBe(200)
    expect([posts(), await statusOf(id)]).toEqual([[], 'CANCELLED'])
  })

  it('the order cannot be read on eBay: nothing is asked, nothing changes', async () => {
    const id = await order()
    wire.order = () => { throw new Error('remote_error') }
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'EBAY_REFUSED', error: expect.stringMatching(/could not be read on eBay/) } })
    expect(posts()).toEqual([])
    await untouched(id)
  })

  it('three presses at the same moment: one cancel', async () => {
    const id = await order()
    const answers = await Promise.all([press(id), press(id), press(id)])
    expect(posts()).toHaveLength(1)
    expect(answers.map((answer) => answer.status).filter((status) => ![200, 202, 409].includes(status))).toEqual([])
    expect([await statusOf(id), new Set(wire.cleaned)]).toEqual(['CANCELLED', new Set([id])])
  })

  it('eBay\'s own news was faster and Nexus has the order cancelled already: that is success, not "nothing was cancelled"', async () => {
    const id = await order()
    const state = wire.state!
    wire.state = async () => { await inside(() => database.client.order.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date() } })); return state() }
    expect(await press(id)).toMatchObject({ status: 200 })
  })
})

describe('not sure: a person looks on eBay and says what they saw', () => {
  const unsure = async () => { const id = await order(); wire.post = () => json(503, {}); await press(id); return id }
  const say = (id: string, cancelled: unknown) => inside(() => answerNotSure(id, cancelled, 'user-1'))
  it('yes: Nexus cancels it too, and the history says who said so', async () => {
    const id = await unsure()
    expect(await say(id, true)).toMatchObject({ status: 200, body: { cancelled: true } })
    expect([await statusOf(id), await stops(id), wire.cleaned]).toEqual(['CANCELLED', null, [id]])
    expect(await tries(id)).toEqual([expect.objectContaining({ state: 'CANCELLED', settledBy: 'user-1', openOrderId: null })])
  })
  it('no: the order stands, its parcel may go, and it can be cancelled once more', async () => {
    const id = await unsure()
    expect(await say(id, false)).toMatchObject({ status: 200, body: { cancelled: false } })
    await untouched(id)
    expect(await stops(id)).toBeNull()
    wire.post = () => json(200, { cancelId: '5000012345' })
    expect((await press(id)).status).toBe(200)
    expect(posts()).toHaveLength(2)
  })
  it('only an open "not sure" takes an answer, and only yes or no', async () => {
    const id = await order()
    expect(await say(id, true)).toMatchObject({ status: 409, body: { code: 'NOT_OPEN' } })
    expect(await say(id, 'yes')).toMatchObject({ status: 400 })
    wire.state = () => json(200, { cancelDetail: { cancelState: 'REFUND_PENDING', cancelStatus: 'CANCEL_PENDING' } })
    await press(id)
    expect(await say(id, true)).toMatchObject({ status: 409, body: { code: 'STILL_ASKED' } })
    await untouched(id)
  })
})

describe('the switch is off', () => {
  it('as before: cancelled in Nexus only, eBay is not told, and the answer says so', async () => {
    vi.stubEnv('NEXUS_ENABLE_EBAY_ORDER_CANCEL', '')
    const id = await order()
    expect(await press(id)).toMatchObject({ status: 200, body: { channelPushbackPending: true, channelAck: { dryRun: true } } })
    expect([wire.calls, await statusOf(id)]).toEqual([[], 'CANCELLED'])
  })
  it('the window says before the press who is told, and never more than is true', () => {
    vi.stubEnv('NEXUS_ENABLE_EBAY_ORDER_CANCEL', '')
    vi.stubEnv('NEXUS_ENABLE_SHOPIFY_ORDER_CANCEL', '')
    expect(cancelInfoOf('EBAY')).toMatchObject({ told: false, title: 'eBay is NOT told.', words: expect.stringMatching(/Cancel it on eBay too/) })
    expect([cancelInfoOf('ETSY').told, cancelInfoOf('MANUAL').told]).toEqual([false, true])
    vi.stubEnv('NEXUS_ENABLE_EBAY_ORDER_CANCEL', 'true')
    vi.stubEnv('NEXUS_ENABLE_SHOPIFY_ORDER_CANCEL', 'true')
    expect(cancelInfoOf('EBAY')).toMatchObject({ told: true, title: 'eBay is asked first.' })
    expect(cancelInfoOf('SHOPIFY')).toMatchObject({ told: true, title: 'Shopify is asked first.', words: expect.stringMatching(/pays the buyer back everything they paid, puts the goods back into its stock and writes to the buyer/) })
  })
})
