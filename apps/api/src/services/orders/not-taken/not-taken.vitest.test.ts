/**
 * An order that a channel sent and Nexus could not take in is never lost without a word: one row, one notice, asked for again by
 * itself, gone when it is in. Amazon, eBay, Etsy and Shopify, each through its own reader. Real SQL (PGlite, production schema, row
 * security, two businesses); no channel is called. Invented orders only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => (database.client as any)[p] }) }))
vi.mock('../../../lib/queue.js', async () => (await import('../../../test-support/returns-app.js')).noQueue(() => vi.fn(async () => undefined)))
vi.mock('../../customer-cache.service.js', () => ({ linkAndRefreshCustomerForOrder: vi.fn(async () => undefined) }))
vi.mock('../../order-events.service.js', () => ({ publishOrderEvent: vi.fn() }))
/** What each channel would send now, by its own number; null = it does not know the order; an Error = no answer. */
const there = vi.hoisted(() => ({ list: [] as unknown[], one: {} as Record<string, unknown>, asked: [] as string[] }))
const answer = vi.hoisted(() => (number: string) => { there.asked.push(number); const it = there.one[number]; if (it instanceof Error) throw it; return it ?? null })
vi.mock('../../marketplaces/amazon.service.js', () => ({ AmazonService: class {
  isConfigured = async () => true; fetchOrders = async () => there.list; fetchOrderById = async (number: string) => answer(number)
  fetchOrderItems = async (number: string) => [{ OrderItemId: `${number}-L1`, SellerSKU: 'NO-SUCH-SKU', QuantityOrdered: 1, ItemPrice: { Amount: '50' } }]
} }))
vi.mock('../../../lib/amazon-sp-client.js', async (original) => ({ ...(await original<object>()), amazonAccount: async () => ({ id: 'acc-AMAZON' }), amazonSpClient: vi.fn() }))
vi.mock('../../ebay-orders.service.js', async (original) => ({ ...(await original<object>()), fetchEbayOrderById: async (_account: string, number: string) => { const it = answer(number); if (!it) throw Object.assign(new Error('gone'), { reason: 'not_found' }); return it } }))
vi.mock('../../etsy/receipts.service.js', async (original) => ({ ...(await original<object>()), pullEtsyReceipt: async (_account: string, number: string) => answer(number) }))

const { withWorkspace } = await import('../../../lib/workspace-context.js')
const { amazonOrdersService } = await import('../../amazon-orders.service.js')
const { ingestEbayOrder } = await import('../../ebay-order-writer.js')
const { ingestEtsyReceipt } = await import('../../etsy/receipt-ingest.js')
const { recordInbound } = await import('../../cx/ingress/ledger.js')
const { ingestShopifyOrderCreate } = await import('../../../routes/shopify-webhooks.js')
const { askAgain, lookAtNotTaken } = await import('./again.js')
const { doneByHand, undoByHand, isBusy, noteNotTaken, notTakenByAccount, openNotTaken, pauseAfter, reasonOf } = await import('./store.js')

const A = 'nexus_legacy_workspace', B = 'test_business_two', OWNER = 'owner-a'
const inside = <T>(work: () => Promise<T>, workspaceId = A): Promise<T> => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const MIN = 60_000, HOUR = 60 * MIN
const later = (ms: number) => new Date(Date.now() + ms)
const eur = (amount: number) => ({ amount, divisor: 100, currency_code: 'EUR' })
const WHEN = Math.floor(Date.now() / 1000) - 3600

type Channel = 'AMAZON' | 'EBAY' | 'ETSY' | 'SHOPIFY'
const NUMBER: Record<Channel, string> = { AMAZON: '404-7000001-0000001', EBAY: '07-00001-00001', ETSY: '3300000001', SHOPIFY: '7700001' }
const raw: Record<Channel, (number: string) => Record<string, unknown>> = {
  AMAZON: (number) => ({ AmazonOrderId: number, PurchaseDate: new Date(WHEN * 1000).toISOString(), LastUpdateDate: new Date(WHEN * 1000).toISOString(), OrderStatus: 'Unshipped', FulfillmentChannel: 'MFN', MarketplaceId: 'APJ6JRA9NG5V4', OrderTotal: { Amount: '50', CurrencyCode: 'EUR' } }),
  EBAY: (number) => ({ orderId: number, creationDate: new Date(WHEN * 1000).toISOString(), orderPaymentStatus: 'PAID', orderFulfillmentStatus: 'NOT_STARTED', buyer: { username: 'prova_buyer' }, pricingSummary: { total: { value: '50.00', currency: 'EUR' } }, lineItems: [{ lineItemId: `${number}-L1`, sku: 'NO-SUCH-SKU', title: 'Stivale', quantity: 1, lineItemCost: { value: '50.00', currency: 'EUR' } }] }),
  ETSY: (number) => ({
    receipt_id: Number(number), receipt_type: 0, seller_user_id: 501, buyer_user_id: 77, buyer_email: 'secret.buyer@example.test', name: 'Prova Segreta', first_line: 'Via Prova 1', second_line: null, city: 'Milano', state: null, zip: '20100', country_iso: 'IT', formatted_address: 'Via Prova 1',
    status: 'paid', is_paid: true, is_shipped: false, created_timestamp: WHEN, create_timestamp: WHEN, updated_timestamp: WHEN, update_timestamp: WHEN, grandtotal: eur(5000), subtotal: eur(5000), total_price: eur(5000), total_shipping_cost: eur(0), total_tax_cost: eur(0), total_vat_cost: eur(0), discount_amt: eur(0), gift_wrap_price: eur(0),
    transactions: [{ transaction_id: 9001, receipt_id: Number(number), seller_user_id: 501, buyer_user_id: 77, title: 'Stivale', listing_id: 12, product_id: 56, sku: 'NO-SUCH-SKU', quantity: 1, price: eur(5000), shipping_cost: eur(0), created_timestamp: WHEN, paid_timestamp: WHEN, shipped_timestamp: null, is_digital: false }], refunds: [], shipments: [],
  }),
  SHOPIFY: (number) => ({ id: Number(number), name: '#1042', created_at: new Date(WHEN * 1000).toISOString(), updated_at: new Date(WHEN * 1000).toISOString(), financial_status: 'paid', fulfillment_status: null, total_price: '50', currency: 'EUR', email: 'secret.buyer@example.test', line_items: [{ id: 9101, sku: 'NO-SUCH-SKU', quantity: 1, price: '50' }] }),
}
/** One reading of one order by the channel's own reader, as its job or its message does it. Never throws: the job goes on. */
const read = async (channel: Channel, number = NUMBER[channel], over: Record<string, unknown> = {}) => {
  const order = { ...raw[channel](number), ...over }
  there.one[number] ??= order
  await inside<unknown>(async () => {
    if (channel === 'AMAZON') { there.list = [order]; return amazonOrdersService.syncNewOrders(new Date(0)) }
    if (channel === 'EBAY') return ingestEbayOrder(order, 'acc-EBAY')
    if (channel === 'ETSY') return ingestEtsyReceipt({ connectionId: 'acc-ETSY', raw: order, binding: { shopId: '77', sellerUserId: '501' }, source: 'poll' })
    const kept = await recordInbound({ channel: 'SHOPIFY', eventType: 'order/create', externalId: `d-${number}`, rawBody: JSON.stringify(order), payload: order, signatureOk: true, verifiedBy: 'shopify_hmac', connectionId: 'acc-SHOPIFY' } as never)
    return ingestShopifyOrderCreate(order as never, { connectionId: 'acc-SHOPIFY', eventId: kept.id! })
  }).catch(() => undefined)
}
/** Every write of an order fails like this, until `works()`. */
const breaks = (code: string) => database.db.exec(`CREATE OR REPLACE FUNCTION test_break_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test: order of secret.buyer@example.test' USING ERRCODE = '${code}'; END $$; DROP TRIGGER IF EXISTS test_break_order ON "Order"; CREATE TRIGGER test_break_order BEFORE INSERT OR UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION test_break_order()`)
const works = () => database.db.exec('DROP TRIGGER IF EXISTS test_break_order ON "Order"')
const rows = (workspaceId = A) => inside<any[]>(() => db().orderNotTaken.findMany({ orderBy: { firstAt: 'asc' } }), workspaceId)
const notices = () => inside<any[]>(() => db().notification.findMany({ where: { type: 'channel-order-ingest-failed' } }))
const orders = () => inside<number>(() => db().order.count())

beforeAll(async () => {
  Object.assign(process.env, { NEXUS_WORKSPACES_ENABLED: '1', NEXUS_ENABLE_SHOPIFY_ORDER_INGEST: '1', NEXUS_ENABLE_ETSY_ORDER_INGEST: '1' })
  database = await formulaDatabase({ maxConnections: 4 })
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', 'Second business', 'active', 'test', '${B}', now());
    INSERT INTO "UserProfile" (id, email, "passwordHash", status, "updatedAt") VALUES ('${OWNER}', 'owner-a@example.test', 'x', 'active', now());
    INSERT INTO "WorkspaceMembership" (id, "workspaceId", "userId", status, "updatedAt") VALUES ('m-a', '${A}', '${OWNER}', 'active', now());
    INSERT INTO "Role" (id, key, name, permissions, "updatedAt") VALUES ('role-owner', 'OWNER', 'Owner', ARRAY[]::text[], now()) ON CONFLICT (key) DO NOTHING;
    INSERT INTO "WorkspaceMemberRole" ("membershipId", "roleId") SELECT 'm-a', id FROM "Role" WHERE key = 'OWNER'`)
  await inside(async () => {
    for (const channelType of ['AMAZON', 'EBAY', 'ETSY', 'SHOPIFY']) await db().channelConnection.create({ data: { id: `acc-${channelType}`, channelType, isActive: true, authStatus: 'connected', externalAccountId: channelType === 'ETSY' ? '501' : `ext-${channelType}`, displayName: `Shop ${channelType}`, identity: { userId: '501', extra: { shopId: '77' } } } })
    await db().etsyReceiptIngest.create({ data: { connectionId: 'acc-ETSY', activatedAt: new Date(0) } })
    await db().shopifyOrderIngest.create({ data: { connectionId: 'acc-SHOPIFY', activatedAt: new Date(0) } })
  })
}, 120_000)
afterAll(async () => { for (const k of ['NEXUS_WORKSPACES_ENABLED', 'NEXUS_ENABLE_SHOPIFY_ORDER_INGEST', 'NEXUS_ENABLE_ETSY_ORDER_INGEST']) delete process.env[k]; await database?.close() })
beforeEach(async () => {
  Object.assign(there, { list: [], one: {}, asked: [] })
  await works()
  await database.db.exec('SET session_replication_role = replica; DELETE FROM "OrderNotTaken"; DELETE FROM "Notification"; DELETE FROM "OrderItem"; DELETE FROM "Order"; DELETE FROM "WebhookEvent"; SET session_replication_role = origin')
})

describe.each(['AMAZON', 'EBAY', 'ETSY', 'SHOPIFY'] as Channel[])('🔴 %s: an order that cannot be written is never lost without a word', (channel) => {
  it('it always fails: ten readings are one row and one notice, without a word of the buyer; it comes in later by itself', async () => {
    await breaks('P0001')
    for (let i = 0; i < 10; i++) await read(channel)
    expect([await orders(), await rows()]).toMatchObject([0, [{ channel, channelOrderId: NUMBER[channel], connectionId: `acc-${channel}`, times: 10, settledAt: null, partly: false }]])
    const told = await notices()
    expect(told).toHaveLength(1)
    const [open] = await inside(() => openNotTaken())
    expect(open).toMatchObject({ number: NUMBER[channel], title: expect.stringMatching(/^(Amazon|eBay|Etsy|Shopify) sent an order that Nexus could not read: /), why: expect.stringMatching(/\w{3}.*\.$/), link: { url: expect.stringContaining(NUMBER[channel]) } })
    expect(JSON.stringify([told, await rows(), open]), 'no buyer, and no raw error').not.toMatch(/secret\.buyer|Prova Segreta|test: order/)
    // The pause is not over: no channel is asked.
    expect([await inside(() => lookAtNotTaken()), there.asked]).toEqual([{ asked: 0, in: 0 }, []])
    // It fails once more: the pause grows, and nobody is told again.
    await inside(() => lookAtNotTaken(later(3 * HOUR)))
    const [still] = await rows()
    expect([still.settledAt, still.times > 10, still.nextTryAt.getTime() - later(3 * HOUR).getTime() > 2.9 * HOUR, (await notices()).length]).toEqual([null, true, true, 1])
    await works()
    expect(await inside(() => lookAtNotTaken(later(7 * HOUR)))).toEqual({ asked: 1, in: 1 })
    expect([await orders(), await rows(), await inside(() => openNotTaken())]).toMatchObject([1, [{ settledHow: 'CAME_IN', settledBy: null, nextTryAt: null }], []])
  })

  it('the database was busy once: written down, told to nobody, and in with the next reading of the channel or by itself', async () => {
    await breaks('40001')
    await read(channel)
    expect([await rows(), await notices(), await inside(() => openNotTaken())]).toMatchObject([[{ code: expect.any(String), toldAt: null }], [], []])
    await works()
    // Shopify sends it only once. eBay's writer, called by a message, leaves the row to the look of the next minute.
    if (channel !== 'SHOPIFY') await read(channel)
    if (channel === 'SHOPIFY' || channel === 'EBAY') await inside(() => lookAtNotTaken(later(5 * MIN)))
    expect([await orders(), await rows(), await notices()]).toMatchObject([1, [{ settledHow: 'CAME_IN' }], []])
  })

  it('busy for longer than half an hour: then the owners are told', async () => {
    await breaks('40001')
    await read(channel)
    await inside(() => db().orderNotTaken.updateMany({ data: { firstAt: later(-31 * MIN) } }))
    await read(channel)
    expect([(await notices()).length, (await inside(() => openNotTaken())).length]).toEqual([1, 1])
  })

  it('"Try again" says what happened; "I did it by hand" keeps who said it, and no later reading opens it again', async () => {
    await breaks('P0001')
    await read(channel)
    const [{ id }] = await rows()
    expect(await inside(() => askAgain(id))).toMatchObject({ state: 'STILL' })
    if (channel !== 'SHOPIFY') {
      there.one[NUMBER[channel]] = new Error('no answer')
      expect(await inside(() => askAgain(id))).toMatchObject({ state: 'NO_ANSWER' })
      there.one[NUMBER[channel]] = null
      expect(await inside(() => askAgain(id))).toMatchObject({ state: 'CANNOT', words: expect.stringContaining('does not know this order') })
    }
    expect(await inside(() => doneByHand(id, OWNER))).toBe(true)
    expect([await inside(() => doneByHand(id, OWNER)), await inside(() => askAgain(id))], 'once').toEqual([false, null])
    await read(channel)
    expect([await rows(), await inside(() => openNotTaken())]).toMatchObject([[{ settledHow: 'BY_HAND', settledBy: OWNER }], []])
    expect(await inside(() => db().auditLog.findFirst({ where: { entityId: id } }))).toMatchObject({ action: 'done-by-hand', userId: OWNER })
  })
})

describe('🔴 what only one channel does', () => {
  it('Etsy: a state that Nexus does not know has its reason in words, and comes in when Etsy sends a word it knows', async () => {
    await read('ETSY', NUMBER.ETSY, { status: 'brand new word' })
    const [row] = await inside(() => openNotTaken())
    expect([await orders(), row.why]).toEqual([0, expect.stringMatching(/brand new word|state|status/i)])
    await read('ETSY')
    expect([await orders(), (await rows())[0].settledHow]).toEqual([1, 'CAME_IN'])
  })
  it('Amazon: a newer order that was stored does not hide the one that failed', async () => {
    await breaks('P0001')
    await read('AMAZON')
    await works()
    await read('AMAZON', '404-9000009-0000009')
    there.list = []
    expect((await rows())[0].settledAt).toBeNull()
    await inside(() => lookAtNotTaken(later(HOUR)))
    expect(await orders()).toBe(2)
  })
  it('Amazon: an order whose line could not be written stands as "not all of it", and closes when the line is in', async () => {
    await database.db.exec(`CREATE OR REPLACE FUNCTION test_break_line() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test line'; END $$; CREATE TRIGGER test_break_line BEFORE INSERT ON "OrderItem" FOR EACH ROW EXECUTE FUNCTION test_break_line()`)
    await read('AMAZON')
    await database.db.exec('DROP TRIGGER test_break_line ON "OrderItem"')
    expect([await orders(), await inside(() => openNotTaken())]).toMatchObject([1, [{ title: `Nexus could not read all of Amazon order ${NUMBER.AMAZON}`, orderId: expect.any(String) }]])
    expect(await inside(() => lookAtNotTaken(later(HOUR)))).toEqual({ asked: 1, in: 1 })
    expect(await inside(() => db().orderItem.count())).toBe(1)
  })
  it('Shopify: a message that Nexus does not keep any more is said in words', async () => {
    await breaks('P0001')
    await read('SHOPIFY')
    await inside(() => db().webhookEvent.updateMany({ data: { archivedAt: new Date() } }))
    expect(await inside(async () => askAgain((await rows())[0].id))).toMatchObject({ state: 'CANNOT', words: expect.stringContaining('Open it in Shopify') })
  })
})

describe('🔴 where a person sees it', () => {
  const owner = { can: () => true, seesMoney: true, userId: OWNER }
  it('Needs you, the number in the menu and Today count it, red; the filter of a channel holds', async () => {
    const [{ needsYou, needsYouCount }, { today }] = [await import('../needs-you.js'), await import('../../today/today.js')]
    await breaks('P0001'); await read('ETSY'); await works()
    const view = await inside(() => needsYou(owner, {}))
    expect(view).toMatchObject({ count: 1, rows: [], notTaken: [{ number: NUMBER.ETSY, orderId: null, account: 'Shop ETSY', link: { words: 'Open on Etsy' } }] })
    expect([await inside(() => needsYouCount()), (await inside(() => needsYou(owner, { channel: 'EBAY' }))).count]).toEqual([1, 0])
    expect((await inside(() => today(owner))).lines.find((line) => line.id === 'waits')).toMatchObject({ count: 1, tone: 'danger', words: 'Not read by Nexus 1' })
  })
  it('Channels: its account has a problem and is not called OK; another account stays OK; a read that fails is "Not checked", never OK', async () => {
    const { readDesk } = await import('../../channel-desk/accounts.js')
    const of = async () => Object.fromEntries((await inside(() => readDesk())).view.accounts.map((a) => [a.channel, [a.state, a.word, a.ordersNotTaken]]))
    await breaks('P0001'); await read('ETSY'); await works()
    expect(await of()).toMatchObject({ ETSY: ['PROBLEMS', '1 problem', 1], EBAY: ['OK', 'OK', 0] })
    await inside(async () => doneByHand((await rows())[0].id, OWNER))
    expect((await of()).ETSY).toEqual(['OK', 'OK', 0])
    await database.db.exec('ALTER TABLE "OrderNotTaken" RENAME TO "OrderNotTaken_away"')
    try { expect((await of()).ETSY).toEqual(['NOT_CHECKED', 'Not checked', null]) } finally { await database.db.exec('ALTER TABLE "OrderNotTaken_away" RENAME TO "OrderNotTaken"') }
  })
  it('the two buttons answer in words; a second press says that it is closed; nobody signed in is refused', async () => {
    const { default: routes } = await import('../../../routes/orders-desk.routes.js')
    const { default: Fastify } = await import('fastify')
    const app = Fastify()
    app.decorateRequest('authUser', null as never)
    app.addHook('preHandler', (request, _reply, done) => { if (request.headers['x-who']) (request as any).authUser = { id: OWNER }; withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, done) })
    await app.register(routes, { prefix: '/api' })
    await breaks('P0001'); await read('EBAY')
    const [{ id }] = await rows()
    const press = (what: string, who = true) => app.inject({ method: 'POST', url: `/api/orders/not-taken/${id}/${what}`, ...(who ? { headers: { 'x-who': '1' } } : {}) })
    const again = await press('again')
    expect([again.statusCode, again.json().state]).toEqual([200, 'STILL'])
    expect((await press('by-hand', false)).statusCode).toBe(403)
    expect((await press('by-hand')).statusCode).toBe(200)
    expect([(await press('by-hand')).json(), (await press('again')).statusCode]).toEqual([{ error: expect.stringContaining('does not wait any more'), code: 'CLOSED' }, 409])
    // A wrong press: the order waits again, asked for soon; once.
    expect([(await press('by-hand/undo')).statusCode, (await press('by-hand/undo')).statusCode]).toEqual([200, 409])
    expect([await rows(), await inside(() => openNotTaken())]).toMatchObject([[{ settledAt: null, settledBy: null, nextTryAt: expect.any(Date) }], [{ id }]])
    await app.close()
  })
})

describe('🔴 two businesses, and the numbers around it', () => {
  it('the same number in two businesses is two rows; each sees, asks and closes only its own', async () => {
    const note = () => noteNotTaken({ channel: 'EBAY', connectionId: null, channelOrderId: 'SAME-1', reason: { code: 'X', words: 'Words.' } })
    await inside(note); await inside(note, B)
    const [mine] = await rows(), [theirs] = await rows(B)
    expect(mine.id).not.toBe(theirs.id)
    expect([await inside(() => doneByHand(theirs.id, OWNER)), await inside(() => askAgain(theirs.id))]).toEqual([false, null])
    await inside(() => doneByHand(mine.id, OWNER)); await inside(() => doneByHand(theirs.id, OWNER), B)
    expect(await inside(() => undoByHand(theirs.id, OWNER)), 'never for another business').toBe(false)
    await inside(() => undoByHand(theirs.id, OWNER), B)
    expect([(await inside(() => openNotTaken())).length, (await inside(() => openNotTaken(), B)).length]).toEqual([0, 1])
  })
  it('two readers at the same moment: one row, one notice; and an account counts its own', async () => {
    await inside(() => Promise.all(Array.from({ length: 6 }, () => noteNotTaken({ channel: 'EBAY', connectionId: 'acc-EBAY', channelOrderId: 'RACE-1', reason: { code: 'X', words: 'Words.' } }))))
    expect([(await rows()).map((r) => r.times), (await notices()).length, await inside(() => notTakenByAccount())]).toEqual([[6], 1, new Map([['acc-EBAY', 1]])])
  })
  it('an order that came in by another way closes its row; an order without a number is said too, and can be done by hand', async () => {
    await inside(() => noteNotTaken({ channel: 'EBAY', connectionId: 'acc-EBAY', channelOrderId: NUMBER.EBAY, reason: { code: 'X', words: 'Words.' } }))
    await inside(() => noteNotTaken({ channel: 'EBAY', connectionId: 'acc-EBAY', channelOrderId: null, reason: { code: 'X', words: 'Words.' } }))
    await inside(() => db().order.create({ data: { channel: 'EBAY', channelOrderId: NUMBER.EBAY, customerName: 'Prova', customerEmail: '', shippingAddress: {}, totalPrice: '1', status: 'PENDING' } }))
    expect((await inside(() => openNotTaken())).map((r) => [r.number, r.title, r.nextTryAt, r.link])).toEqual([[null, 'eBay sent an order without a number, and Nexus could not read it', null, null]])
    await inside(() => lookAtNotTaken())
    expect((await rows()).map((r) => r.settledHow)).toEqual(['CAME_IN', null])
  })
  it('the pause grows with the wait, from 2 minutes to a day; a busy database is told from a wrong value', () => {
    const now = new Date('2026-12-25T12:00:00Z'), ago = (ms: number) => new Date(now.getTime() - ms)
    expect([0, 10 * MIN, 5 * HOUR, 240 * HOUR].map((ms) => (pauseAfter(ago(ms), now).getTime() - now.getTime()) / MIN)).toEqual([2, 10, 300, 1440])
    expect([isBusy({ code: 'P2034' }), isBusy(new Error('deadlock detected')), isBusy(new Error('Unknown status'))]).toEqual([true, true, false])
    expect(reasonOf(Object.assign(new Error('Unique (email=secret.buyer@example.test)'), { code: 'P2002' }))).toEqual({ code: 'P2002', words: 'Nexus could not write this order (code P2002).' })
  })
})
