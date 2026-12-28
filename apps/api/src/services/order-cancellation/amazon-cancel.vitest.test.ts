/**
 * The seller's cancel on Amazon and on Shopify, and the job that reads the answers, on real SQL (PGlite, production schema
 * and policies) and the real cancel service. The wire is a spy: nothing is ever sent.
 *
 *   The channel is asked FIRST. Cancelled there → cancelled here, goods back. Refused, not done yet, no clear answer →
 *   nothing changes here. Amazon's "I took the file" is no answer: only the file's result is.
 *
 * Until 2026-12-24 Nexus cancelled both here first, put the goods back, and then told the channel: Amazon's result was never
 * read, and Shopify's buyer was not paid back although the preview said so.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { gzipSync } from 'node:zlib'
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
type Sent = { method?: string; path: string; body?: any; kind?: string; idempotent?: boolean; accountId?: string }
const wire = vi.hoisted(() => ({
  sent: [] as unknown[], files: [] as string[], order: null as null | (() => unknown), answers: {} as Record<string, () => Response>, report: '' as string, alerts: [] as Array<{ kind: string; title: string; body: string }>, cleaned: [] as string[],
  shop: { ops: [] as Array<{ query: string; variables: any }>, order: null as null | (() => unknown), cancel: null as null | (() => unknown), jobDone: false },
}))
vi.mock('../gateway/amazon-sdk.js', async (original) => ({
  ...(await original<object>()),
  amazonSellerFetch: vi.fn(async (request: { method?: string; path: string }) => {
    wire.sent.push(request)
    const key = `${request.method ?? 'GET'} ${request.path.replace('/feeds/2021-06-30', '').replace(/(documents|feeds)\/.+/, '$1/:id')}`
    if (!wire.answers[key]) throw new Error(`not expected: ${key}`)
    return wire.answers[key]()
  }),
}))
vi.mock('../marketplaces/amazon.service.js', async (original) => ({ ...(await original<object>()), AmazonService: class { fetchOrderById = async () => wire.order!() } }))
vi.mock('../../lib/amazon-sp-client.js', async (original) => ({ ...(await original<object>()), getAmazonSellerId: async () => 'TESTSELLER' }))
vi.mock('../connection-resolver.service.js', async (original) => ({ ...(await original<object>()), resolveConnection: vi.fn(async () => ({ id: 'conn-1' })), listActiveConnections: vi.fn(async () => [{ id: 'shop-1' }]) }))
vi.mock('../cx/channel-alerts.service.js', async (original) => ({ ...(await original<object>()), raiseChannelAlert: vi.fn(async (alert: never) => { wire.alerts.push(alert); return { created: 1, deduped: 0, recipients: 1 } }) }))
vi.mock('../shopify/admin-client.js', async (original) => ({
  ...(await original<object>()),
  shopifyAdmin: vi.fn(async () => ({ domain: 'x.myshopify.com', graphql: async (query: string, variables: unknown) => {
    wire.shop.ops.push({ query, variables })
    if (query.includes('orderCancel(')) return wire.shop.cancel!()
    return { order: wire.shop.order!(), ...(query.includes('job(') ? { job: { id: 'gid://shopify/Job/1', done: wire.shop.jobDone } } : {}) }
  } })),
}))
vi.mock('./index.js', async (original) => { const real = await original<typeof import('./index.js')>(); return { ...real, handleOrderCancelled: vi.fn(async (id: string) => { wire.cleaned.push(id); return real.handleOrderCancelled(id) }) } })

import { GatewayNoAnswer, GatewayRefusal } from '../gateway/gateway.js'
import { cancelFile, readReport } from './amazon-cancel.js'
import { lookAtOpenCancels } from './cancel-look.service.js'
import { cancelOrder, channelCancelMode } from './cancel-order.service.js'
import { mapReasonToAmazon, mapReasonToShopify } from './cancel-reasons.js'
import { __test as shopifyTest } from './shopify-cancel.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
const report = (good: number, bad: number, words = '') => `<?xml version="1.0"?><AmazonEnvelope><MessageType>ProcessingReport</MessageType><Message><MessageID>1</MessageID><ProcessingReport><StatusCode>Complete</StatusCode><ProcessingSummary><MessagesProcessed>1</MessagesProcessed><MessagesSuccessful>${good}</MessagesSuccessful><MessagesWithError>${bad}</MessagesWithError><MessagesWithWarning>0</MessagesWithWarning></ProcessingSummary>${words ? `<Result><MessageID>1</MessageID><ResultCode>Error</ResultCode><ResultMessageCode>1</ResultMessageCode><ResultDescription>${words}</ResultDescription></Result>` : ''}</ProcessingReport></Message></AmazonEnvelope>`
const MINUTE = 60_000
let n = 0
const make = (data: object) => inside(async () => (await database.client.order.create({ data: { status: 'PROCESSING', totalPrice: '30.00', customerName: 'Testa Persona', customerEmail: 'testa@example.test', shippingAddress: {}, ...data } as never })).id)
const amazon = (over: object = {}) => make({ channel: 'AMAZON', marketplace: 'NL', fulfillmentMethod: 'FBM', channelOrderId: `900-${++n}`, items: { create: [{ sku: 'T-1', quantity: 1, price: '10.00', externalLineItemId: 'item-1' }, { sku: 'T-2', quantity: 2, price: '10.00', externalLineItemId: 'item-2' }] }, ...over })
const shopify = () => make({ channel: 'SHOPIFY', marketplace: 'IT', channelOrderId: `50${++n}` })
const press = (id: string, reason = 'Out of stock') => inside(() => cancelOrder(id, reason, { warn: () => {}, error: () => {} }, 'user-1'))
const look = (minutes = 2) => inside(() => lookAtOpenCancels(new Date(Date.now() + minutes * MINUTE)))
const row = (id: string) => inside(() => database.client.order.findUniqueOrThrow({ where: { id }, select: { status: true, cancelOpen: true } }))
const tries = (id: string) => inside(() => database.client.channelCancel.findMany({ where: { orderId: id }, orderBy: { askedAt: 'asc' } }))
const feeds = () => (wire.sent as Sent[]).filter((s) => s.method === 'POST' && s.path.endsWith('/feeds'))
const untouched = async (id: string, stops: string | null) => { expect(await row(id)).toEqual({ status: 'PROCESSING', cancelOpen: stops }); expect(wire.cleaned).not.toContain(id) }

beforeAll(async () => { database = await formulaDatabase(); shopifyTest.waits = [0, 0]; shopifyTest.again = 0 }, 180_000)
beforeEach(async () => {
  vi.unstubAllEnvs()
  vi.stubEnv('NEXUS_ENABLE_AMAZON_ORDER_CANCEL', 'true')
  vi.stubEnv('NEXUS_ENABLE_SHOPIFY_ORDER_CANCEL', 'true')
  await inside(() => database.client.channelCancel.deleteMany({}))
  Object.assign(wire, { sent: [], files: [], alerts: [], cleaned: [], report: report(1, 0), order: () => ({ OrderStatus: 'Unshipped', FulfillmentChannel: 'MFN' }) })
  wire.answers = {
    'POST /documents': () => json(201, { feedDocumentId: 'doc-in', url: 'https://storage.example.test/in' }), 'POST /feeds': () => json(202, { feedId: 'feed-7' }),
    'GET /feeds/:id': () => json(200, { feedId: 'feed-7', processingStatus: 'DONE', resultFeedDocumentId: 'doc-out' }), 'GET /documents/:id': () => json(200, { url: 'https://storage.example.test/out', compressionAlgorithm: 'GZIP' }),
  }
  Object.assign(wire.shop, { ops: [], jobDone: false, order: () => ({ id: 'x', cancelledAt: null, displayFulfillmentStatus: 'UNFULFILLED' }), cancel: () => { wire.shop.order = () => ({ id: 'x', cancelledAt: '2027-01-02T10:00:00Z', displayFulfillmentStatus: 'UNFULFILLED' }); return { orderCancel: { job: { id: 'gid://shopify/Job/1', done: false }, orderCancelUserErrors: [] } } } })
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: { method?: string; body?: string }) => { if (init?.method === 'PUT') { wire.files.push(String(init.body)); return new Response(null, { status: 200 }) } return new Response(gzipSync(wire.report)) }))
})
afterAll(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); await database?.close() }, 30_000)

describe('Amazon: what it gets', () => {
  it('one file for this order with Amazon\'s own line numbers and the reason, for the order\'s own market, as an action that is never repeated', async () => {
    const id = await amazon()
    expect(await press(id)).toMatchObject({ status: 202, body: { asked: true, code: 'AMAZON_ASKED', words: expect.stringMatching(/Amazon has the cancel, but it is not done yet.*Do not ship it/) } })
    expect(feeds()).toEqual([expect.objectContaining({ kind: 'action', idempotent: false, accountId: 'conn-1', body: { feedType: 'POST_ORDER_ACKNOWLEDGEMENT_DATA', marketplaceIds: ['A1805IZSGTT6HS'], inputFeedDocumentId: 'doc-in' } })])
    expect(wire.files).toHaveLength(1)
    expect(wire.files[0]).toMatch(/<MerchantIdentifier>TESTSELLER<.*<StatusCode>Failure<\/StatusCode>\s*<Item><AmazonOrderItemCode>item-1<\/AmazonOrderItemCode><CancelReason>NoInventory<\/CancelReason><\/Item>\s*<Item><AmazonOrderItemCode>item-2</s)
    expect(wire.files[0]).not.toContain('<AmazonOrderItemCode>0<')
  })
  it('the reason in Amazon\'s word; an unknown one is never "no stock", and a customer\'s wrong address is not "the buyer cancelled"', () => {
    expect(['Out of stock', 'The buyer asked to cancel', 'Wrong address', 'Buyer wants an exchange', 'Cancelled by operator', undefined].map(mapReasonToAmazon)).toEqual(['NoInventory', 'BuyerCanceled', 'ShippingAddressUndeliverable', 'BuyerCanceled', 'GeneralAdjustment', 'GeneralAdjustment'])
    expect(mapReasonToAmazon('The customer gave a wrong address')).toBe('ShippingAddressUndeliverable')
    expect(['Out of stock', 'The buyer asked to cancel', 'looks like fraud', undefined].map(mapReasonToShopify)).toEqual(['INVENTORY', 'CUSTOMER', 'FRAUD', 'OTHER'])
  })
  it('nothing of an order gets into the file as markup', () => {
    expect(cancelFile({ sellerId: 'a<b', amazonOrderId: '1&2', itemIds: ['"3"'], reason: 'NoInventory' })).toMatch(/a&lt;b.*1&amp;2.*&quot;3&quot;/s)
  })
  it.each([
    ['it still checks the payment', { OrderStatus: 'Pending' }, /still checks the payment/], ['a part has left', { OrderStatus: 'PartiallyShipped' }, /has left/], ['Amazon ships it', { OrderStatus: 'Unshipped', FulfillmentChannel: 'AFN' }, /only Amazon can cancel/],
  ])('%s: refused, no file is sent, the parcel may go', async (_name, order, words) => {
    const id = await amazon()
    wire.order = () => order
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'AMAZON_REFUSED', error: expect.stringMatching(words) } })
    expect([wire.sent, wire.files]).toEqual([[], []])
    await untouched(id, null)
  })
  it('a line without Amazon\'s number: nothing is asked, half an order is never cancelled', async () => {
    const id = await amazon({ items: { create: [{ sku: 'T-1', quantity: 1, price: '10.00', externalLineItemId: 'item-1' }, { sku: 'T-2', quantity: 1, price: '10.00' }] } })
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'AMAZON_REFUSED', error: expect.stringMatching(/numbers of the lines/) } })
    expect(wire.sent).toEqual([])
    await untouched(id, null)
  })
})

describe('Amazon: its answer', () => {
  it('🔴 "I took the file" cancels nothing here; the result does, minutes later, and the goods go back once', async () => {
    const id = await amazon()
    await press(id)
    await untouched(id, 'ASKED')
    wire.answers['GET /feeds/:id'] = () => json(200, { processingStatus: 'IN_PROGRESS' })
    expect(await look()).toMatchObject({ looked: 1, waiting: 1, cancelled: 0 })
    await untouched(id, 'ASKED')
    wire.answers['GET /feeds/:id'] = () => json(200, { processingStatus: 'DONE', resultFeedDocumentId: 'doc-out' })
    expect(await look(5)).toMatchObject({ looked: 1, cancelled: 1 })
    expect(await row(id)).toEqual({ status: 'CANCELLED', cancelOpen: null })
    expect(wire.cleaned).toEqual([id])
    expect(await tries(id)).toEqual([expect.objectContaining({ state: 'CANCELLED', channelRef: 'feed-7', channelReason: 'NoInventory', askedBy: 'user-1', openOrderId: null })])
    expect(await look(60)).toMatchObject({ looked: 0 })
    expect([feeds().length, wire.alerts]).toEqual([1, []])
  })
  it('refused in the file: the order stands, the parcel may go, the owners read Amazon\'s words, and another reason may be tried', async () => {
    const id = await amazon()
    await press(id)
    wire.report = report(0, 1, 'The order was already shipped &amp; closed.')
    expect(await look()).toMatchObject({ refused: 1 })
    await untouched(id, null)
    expect(wire.alerts).toEqual([expect.objectContaining({ kind: 'channel-cancel-answer', title: expect.stringMatching(/Amazon did not cancel order 900-/), body: expect.stringMatching(/already shipped & closed\. Nothing was cancelled\. The order stands/) })])
    expect((await press(id, 'Wrong address')).status).toBe(202)
    expect((await tries(id)).map((t) => [t.state, t.channelReason])).toEqual([['REFUSED', 'NoInventory'], ['ASKED', 'ShippingAddressUndeliverable']])
  })
  it('the file breaks at Amazon (FATAL): refused, never "cancelled"', async () => {
    const id = await amazon()
    await press(id)
    wire.answers['GET /feeds/:id'] = () => json(200, { processingStatus: 'FATAL' })
    expect(await look()).toMatchObject({ refused: 1 })
    await untouched(id, null)
  })
  it.each([
    ['no report yet', () => { wire.answers['GET /feeds/:id'] = () => json(200, { processingStatus: 'DONE' }) }], ['a report nobody can read', () => { wire.report = 'nonsense' }],
    ['Amazon does not answer', () => { wire.answers['GET /feeds/:id'] = () => { throw new GatewayNoAnswer('AMAZON_SP', 'feeds.getFeed', 'timeout', 'timed out') } }],
  ])('%s: not done yet; after hours nobody knows, and a person is asked once', async (_name, breaks) => {
    const id = await amazon()
    await press(id)
    breaks()
    expect(await look()).toMatchObject({ waiting: 1 })
    await untouched(id, 'ASKED')
    expect(await look(7 * 60)).toMatchObject({ unsure: 1 })
    await untouched(id, 'NOT_SURE')
    await look(9 * 60)
    expect(wire.alerts).toHaveLength(1)
    expect(wire.alerts[0].title).toMatch(/Not sure if Amazon cancelled order/)
  })
  it('the answer to "work on it" is lost: not sure, and no second file leaves, whoever presses; Amazon\'s own order settles it', async () => {
    const id = await amazon()
    wire.answers['POST /feeds'] = () => { throw new GatewayNoAnswer('AMAZON_SP', 'feeds.createFeed', 'timeout', 'timed out') }
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'AMAZON_NOT_SURE', error: expect.stringMatching(/Look at the order on Amazon/) } })
    await press(id)
    await look(30)
    await untouched(id, 'NOT_SURE')
    expect(feeds()).toHaveLength(1)
    wire.order = () => ({ OrderStatus: 'Canceled' })
    expect(await look(120)).toMatchObject({ cancelled: 1 })
    expect(await row(id)).toEqual({ status: 'CANCELLED', cancelOpen: null })
  })
  it.each([
    ['the place for the file is refused', 'POST /documents', () => json(403, { errors: [{ message: 'Access denied.' }] }), /not asked: Access denied/], ['the account needs a sign-in', 'POST /documents', () => { throw new GatewayRefusal('held', 'ACCOUNT_NEEDS_SIGNIN', 'The account needs a new sign-in.', 409) }, /needs a new sign-in/],
    ['the file is refused at once', 'POST /feeds', () => json(400, { errors: [{ message: 'Feed type not allowed.' }] }), /refused the cancel: Feed type not allowed/],
  ])('%s: surely not asked, and the next press may ask', async (_name, call, answer, words) => {
    const id = await amazon()
    wire.answers[call] = answer
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'AMAZON_REFUSED', error: expect.stringMatching(words) } })
    await untouched(id, null)
    wire.answers['POST /documents'] = () => json(201, { feedDocumentId: 'doc-in', url: 'https://storage.example.test/in' })
    wire.answers['POST /feeds'] = () => json(202, { feedId: 'feed-8' })
    expect((await press(id)).status).toBe(202)
  })
  it('the server died while it asked: nobody knows, and nothing is asked again', async () => {
    const id = await amazon()
    await inside(async () => { await database.client.channelCancel.create({ data: { orderId: id, openOrderId: id, channel: 'AMAZON', reason: 'x', state: 'ASKING', askedAt: new Date(Date.now() - 10 * MINUTE) } }); await database.client.order.update({ where: { id }, data: { cancelOpen: 'ASKED' } }) })
    expect(await look(0)).toMatchObject({ unsure: 1 })
    await untouched(id, 'NOT_SURE')
    expect(feeds()).toEqual([])
  })
  it('Amazon\'s own news was faster (the order sync cancelled it): the try is over with it', async () => {
    const id = await amazon()
    await press(id)
    await inside(async () => { await database.client.order.update({ where: { id }, data: { status: 'CANCELLED' } }); await (await import('./index.js')).handleOrderCancelled(id) })
    expect(await row(id)).toEqual({ status: 'CANCELLED', cancelOpen: null })
    expect(await tries(id)).toEqual([expect.objectContaining({ state: 'CANCELLED', openOrderId: null })])
  })
  it('it left in the meantime (a carrier\'s scan): Nexus changes nothing and says it loudly', async () => {
    const id = await amazon()
    await press(id)
    await inside(() => database.client.order.update({ where: { id }, data: { status: 'SHIPPED', shippedAt: new Date() } }))
    await look()
    expect(await row(id)).toEqual({ status: 'SHIPPED', cancelOpen: null })
    expect(wire.cleaned).toEqual([])
    expect(wire.alerts[0].title).toMatch(/Amazon cancelled order .* but its parcel has left/)
  })
  it('the report: one good message is a yes, an error is a no with its words, anything else is unclear', () => {
    expect([report(1, 0), report(0, 1, 'No.'), report(0, 1), report(0, 0), '<html>'].map(readReport)).toEqual([{ taken: true }, { taken: false, words: 'No.' }, { taken: false, words: 'Amazon gave no reason' }, null, null])
  })
})

describe('Shopify', () => {
  const mutations = () => wire.shop.ops.filter((op) => op.query.startsWith('mutation'))
  it('🔴 cancels WITH the refund, puts the goods back there and writes to the buyer; Nexus follows only when the order is cancelled there', async () => {
    const id = await shopify()
    expect(await press(id, 'The buyer asked to cancel')).toMatchObject({ status: 200, body: { channelPushbackPending: false, channelAck: { ok: true, ackRef: 'gid://shopify/Job/1' } } })
    expect(mutations().map((op) => op.variables)).toEqual([expect.objectContaining({ reason: 'CUSTOMER', restock: true, notifyCustomer: true, refundMethod: { originalPaymentMethodsRefund: true } })])
    expect([await row(id), wire.cleaned]).toEqual([{ status: 'CANCELLED', cancelOpen: null }, [id]])
    expect(channelCancelMode('SHOPIFY')).toMatch(/pays the buyer back everything they paid/)
  })
  it('Shopify says no: nothing changes here, with its words', async () => {
    const id = await shopify()
    wire.shop.cancel = () => ({ orderCancel: { job: null, orderCancelUserErrors: [{ field: null, message: 'Cannot cancel an order that has active returns', code: 'INVALID' }] } })
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'SHOPIFY_REFUSED', error: expect.stringMatching(/Shopify refused the cancel: Cannot cancel an order that has active returns\. Nothing was cancelled/) } })
    await untouched(id, null)
  })
  it('it takes longer: not "cancelled" yet; the job finishes it', async () => {
    const id = await shopify()
    wire.shop.cancel = () => ({ orderCancel: { job: { id: 'gid://shopify/Job/1', done: false }, orderCancelUserErrors: [] } })
    expect(await press(id)).toMatchObject({ status: 202, body: { code: 'SHOPIFY_ASKED' } })
    await untouched(id, 'ASKED')
    wire.shop.order = () => ({ id: 'x', cancelledAt: '2027-01-02T10:00:00Z' })
    expect(await look()).toMatchObject({ cancelled: 1 })
    expect((await row(id)).status).toBe('CANCELLED')
    expect(mutations()).toHaveLength(1)
  })
  it('its job ended and the order still stands: refused', async () => {
    const id = await shopify()
    wire.shop.cancel = () => { wire.shop.jobDone = true; return { orderCancel: { job: { id: 'gid://shopify/Job/1', done: false }, orderCancelUserErrors: [] } } }
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'SHOPIFY_REFUSED', error: expect.stringMatching(/ended the cancel without cancelling/) } })
    await untouched(id, null)
  })
  it('a lost answer: not sure, never a second cancel and so never a second refund', async () => {
    const id = await shopify()
    wire.shop.cancel = () => { throw new GatewayNoAnswer('SHOPIFY', 'graphql.orderCancel', 'network', 'reset') }
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'SHOPIFY_NOT_SURE' } })
    await press(id)
    await look(30)
    expect(mutations()).toHaveLength(1)
    await untouched(id, 'NOT_SURE')
  })
  it('a part has left at Shopify: nothing is asked', async () => {
    const id = await shopify()
    wire.shop.order = () => ({ id: 'x', cancelledAt: null, displayFulfillmentStatus: 'PARTIALLY_FULFILLED' })
    expect(await press(id)).toMatchObject({ status: 409, body: { code: 'SHOPIFY_REFUSED' } })
    expect(mutations()).toEqual([])
  })
})

describe('a switch that is off', () => {
  it.each([['AMAZON', amazon], ['SHOPIFY', shopify]] as const)('%s: as before, only Nexus cancels, nobody is asked, and the answer says so', async (channel, order) => {
    vi.stubEnv(`NEXUS_ENABLE_${channel}_ORDER_CANCEL`, '')
    const id = await order()
    expect(await press(id)).toMatchObject({ status: 200, body: { channelPushbackPending: true, channelAck: { dryRun: true } } })
    expect([wire.sent, wire.shop.ops, await tries(id), (await row(id)).status]).toEqual([[], [], [], 'CANCELLED'])
  })
})
