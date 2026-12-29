/**
 * 🔴 A seller account that is lent to another business ("may publish") is read only by the business that owns it.
 *
 * The borrower may send its own listings to the account, so it sees the account, and it can get its key. A job that reads "every
 * account" would then bring the owner's returns (with the buyers' words) and A+ documents into the borrower. The real policies, the
 * real lending row; the channels are stand-ins that write down which account was asked. Every name and number is made up.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomBytes } from 'node:crypto'
import { formulaDatabase } from '../test-support/formula-database.js'
import { noQueue } from '../test-support/returns-app.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const asked = vi.hoisted(() => ({ amazon: [] as string[], aplus: [] as string[], ebay: [] as string[], etsy: [] as string[], money: [] as string[], orders: [] as string[], shopify: [] as string[] }))
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => noQueue(() => vi.fn()))
vi.mock('../lib/amazon-sp-client.js', async (original) => ({ ...(await original<object>()), getAmazonRegion: async () => 'eu' }))
// One line of the owner's report, with a buyer's words.
const LINE = { 'return-date': '2026-12-11T10:00:00+00:00', 'order-id': 'TEST-111', sku: 'TEST-SKU', quantity: '1', 'detailed-disposition': 'SELLABLE', reason: 'UNWANTED_ITEM', status: 'Reimbursed', 'license-plate-number': 'LPN1', 'customer-comments': 'Words of a buyer' }
vi.mock('./sp-api-reports.service.js', () => ({ fetchSpApiReport: async ({ accountId, reportType }: { accountId?: string; reportType: string }) => {
  asked.amazon.push(accountId ?? 'none')
  // As lib/amazon-sp-client.ts does for a caller that names no account and has none of its own.
  if (!accountId) throw new Error('Connect an Amazon seller account in Channels before using Amazon.')
  return { payload: reportType.includes('FBA') ? [Object.keys(LINE).join('\t'), Object.values(LINE).join('\t')].join('\n') : '' }
} }))
vi.mock('./aplus/aplus-client.js', async (original) => ({ ...(await original<object>()),
  resolveAplusMarket: async ({ market, accountId }: { market: string; accountId: string }) => ({ accountId, marketplaceId: 'MP', market, marketName: market, language: 'it', locale: 'it-IT', publishMode: 'live' }),
  searchContentDocuments: async ({ accountId }: { accountId: string }) => { asked.aplus.push(accountId); return { records: [], nextPageToken: null, warnings: [] } },
}))
// One order of the owner, as eBay's Fulfillment API answers it, and the money of that order.
vi.mock('./gateway/ebay.js', async (original) => ({ ...(await original<object>()), ebaySend: async (connectionId: string) => {
  asked.orders.push(connectionId)
  const orders = connectionId !== 'owner-EBAY' ? [] : [{ orderId: '12-34567-89012', creationDate: new Date().toISOString(), orderPaymentStatus: 'PAID', orderFulfillmentStatus: 'NOT_STARTED', buyer: { username: 'buyer_of_the_owner' }, pricingSummary: { total: { value: '20.00', currency: 'EUR' } },
    lineItems: [{ lineItemId: '10001', sku: 'TEST-SKU', title: 'Jacket', quantity: 1, lineItemCost: { value: '20.00', currency: 'EUR' } }] }]
  return new Response(JSON.stringify({ orders }), { status: 200 })
} }))
vi.mock('./cx/connectors/ebay/client.js', async (original) => ({ ...(await original<object>()), ebayFetch: async (connectionId: string) => {
  asked.money.push(connectionId)
  const transactions = connectionId !== 'owner-EBAY' ? [] : [{ transactionId: 'TX-1', transactionType: 'SALE', transactionStatus: 'PAYOUT', transactionDate: new Date().toISOString(), orderId: '12-34567-89012', amount: { value: '20.00', currency: 'EUR' }, totalFeeAmount: { value: '2.00', currency: 'EUR' } }]
  return new Response(JSON.stringify({ transactions, total: transactions.length }), { status: 200 })
} }))
vi.mock('./etsy/receipts.service.js', async (original) => ({ ...(await original<object>()), pullEtsyReceiptsPage: async (connectionId: string) => { asked.etsy.push(connectionId); return { results: [], count: 0 } } }))
import { runOrdersPoll } from '../jobs/ebay-orders-sync.job.js'
import { pollEtsyReceipts } from '../jobs/etsy-receipts-poll.job.js'
import { syncEbayFinancialEvents } from './ebay-financial-events.service.js'
import { activateEtsyIngest } from './etsy/receipt-ingest.js'
import { pollAmazonReturns } from './amazon-returns/ingest.service.js'
import { readAplusNow } from './aplus/aplus-read.service.js'
import { pollEbayReturns } from './ebay-returns/ingest.service.js'
import { readShopifyReturns } from './shopify-returns/ingest.service.js'

process.env.NEXUS_CREDENTIAL_ENC_KEY = randomBytes(32).toString('base64')
const { encryptCredentials } = await import('../lib/crypto.js')
const { getAccessToken } = await import('./cx/token.service.js')
const OWNER = LEGACY_WORKSPACE_ID, BORROWER = 'test_business_two'
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const account = async (workspaceId: string, channelType: string, name: string) => {
  const later = new Date(Date.now() + 86_400_000), key = await encryptCredentials({ accessToken: `key-of-${name}`, refreshToken: 'test-refresh', accessTokenExpiresAt: later.toISOString(), refreshTokenExpiresAt: later.toISOString() })
  await inside(workspaceId, () => db().channelConnection.create({ data: { id: name, channelType, managedBy: 'oauth', authStatus: 'connected', isActive: true, isPrimary: true, externalAccountId: `seller-${name}`, credentialsEnc: key.blob, credentialsKeyId: key.keyId, accessTokenExpiresAt: later } }))
}
const rowsOf = (workspaceId: string) => inside(workspaceId, async () => ({ orders: await db().order.count() as number, holds: await db().stockReservation.count() as number, movements: await db().stockMovement.count() as number, money: await db().financialTransaction.count() as number, notices: await db().notification.count() as number }))
const returns = (workspaceId: string) => inside(workspaceId, () => db().return.count() as Promise<number>)

let before: string | undefined
beforeAll(async () => {
  before = process.env.NEXUS_WORKSPACES_ENABLED
  process.env.NEXUS_WORKSPACES_ENABLED = '1'; process.env.NEXUS_ENABLE_ETSY_ORDER_INGEST = '1'
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${BORROWER}', 'Second business', 'active', 'test', '${BORROWER}', now())`)
  for (const channel of ['AMAZON', 'EBAY', 'ETSY', 'SHOPIFY']) {
    await account(OWNER, channel, `owner-${channel}`)
    await inside(OWNER, () => db().channelAccountGrant.create({ data: { connectionId: `owner-${channel}`, workspaceId: BORROWER, ownerWorkspaceId: OWNER, mode: 'publish', grantedByUserId: 'test' } }))
  }
  // Notices go to the owner of a business: without a person in it a notice could not be seen here.
  await database.db.exec(`INSERT INTO "UserProfile" (id, email, "displayName", status, "updatedAt") VALUES ('test-person', 'person@example.test', 'Prova', 'active', now());
    INSERT INTO "Role" (id, key, name, "isSystem", "updatedAt") VALUES ('test-owner-role', 'OWNER', 'Owner', true, now()) ON CONFLICT DO NOTHING;
    INSERT INTO "WorkspaceMembership" (id, "workspaceId", "userId", status, "updatedAt") VALUES ('member-a', '${OWNER}', 'test-person', 'active', now()), ('member-b', '${BORROWER}', 'test-person', 'active', now());
    INSERT INTO "WorkspaceMemberRole" ("membershipId", "roleId") SELECT m.id, r.id FROM "WorkspaceMembership" m, "Role" r WHERE r.key = 'OWNER'`)
  // The borrower has an eBay account of its own, and no Amazon and no shop.
  await account(BORROWER, 'EBAY', 'borrower-EBAY')
  for (const id of [OWNER, BORROWER]) await inside(id, () => db().marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon IT', region: 'EU', currency: 'EUR', language: 'it', marketplaceId: 'APJ6JRA9NG5V4', isActive: true, isParticipating: true } }))
}, 120_000)
afterAll(async () => {
  delete process.env.NEXUS_ENABLE_ETSY_ORDER_INGEST; delete process.env.NEXUS_CREDENTIAL_ENC_KEY
  if (before === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = before
  await database?.close()
})
beforeEach(() => { for (const list of Object.values(asked)) list.length = 0 })

describe('🔴 the borrower never reads the account of the owner', () => {
  it('it does see the lent accounts and gets their key: without that the tests below prove nothing', async () => {
    expect(await inside(BORROWER, () => getAccessToken('owner-EBAY'))).toBe('key-of-owner-EBAY')
    expect(await inside(BORROWER, async () => ((await db().channelConnection.findMany({ select: { id: true }, orderBy: { id: 'asc' } })) as Array<{ id: string }>).map((c) => c.id))).toEqual(['borrower-EBAY', 'owner-AMAZON', 'owner-EBAY', 'owner-ETSY', 'owner-SHOPIFY'])
  })
  it('returns of Amazon', async () => {
    await inside(BORROWER, () => pollAmazonReturns())
    expect([asked.amazon, await returns(BORROWER)]).toEqual([[], 0])
    await inside(OWNER, () => pollAmazonReturns())
    expect([[...new Set(asked.amazon)], await returns(OWNER), await returns(BORROWER)]).toEqual([['owner-AMAZON'], 1, 0])
  })
  it('returns of eBay', async () => {
    const one = { returnId: '501', state: 'RETURN_REQUESTED', creationInfo: { creationDate: { value: '2026-12-10T09:00:00.000Z' }, reason: 'WRONG_SIZE', comments: { content: 'Words of a buyer' }, item: { itemId: '110', transactionId: 'T-1', returnQuantity: 1 } } }
    const read = { search: async (id: string) => { asked.ebay.push(id); const members = id === 'owner-EBAY' ? [one] : []; return { members, total: members.length } }, get: async () => null } as never
    const count = (id: string) => inside(id, () => db().return.count({ where: { channel: 'EBAY' } }) as Promise<number>)
    await inside(BORROWER, () => pollEbayReturns({ read }))
    expect({ asked: asked.ebay, borrower: await count(BORROWER) }).toEqual({ asked: ['borrower-EBAY'], borrower: 0 })
    await inside(OWNER, () => pollEbayReturns({ read }))
    expect({ asked: asked.ebay, owner: await count(OWNER), borrower: await count(BORROWER) }).toEqual({ asked: ['borrower-EBAY', 'owner-EBAY'], owner: 1, borrower: 0 })
  })
  it('returns of Shopify', async () => {
    const read = async (id: string) => { asked.shopify.push(id); return (async () => ({ data: { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } }, errors: [] })) as never }
    expect(await inside(BORROWER, () => readShopifyReturns({ read }))).toMatchObject({ shops: 0 })
    expect(await inside(OWNER, () => readShopifyReturns({ read }))).toMatchObject({ shops: 1 })
    expect(asked.shopify).toEqual(['owner-SHOPIFY'])
  })
  // The database refuses these itself (workspaces/reference-guard.sql), and the writer of eBay orders asks for its own account.
  it('🔴 orders of eBay: no order, no hold, no movement of stock reaches the borrower', async () => {
    await inside(BORROWER, () => runOrdersPoll())
    expect(await rowsOf(BORROWER)).toMatchObject({ orders: 0, holds: 0, movements: 0 })
    await inside(OWNER, () => runOrdersPoll())
    expect([(await rowsOf(OWNER)).orders, (await rowsOf(BORROWER)).orders]).toEqual([1, 0])
  })
  it('the borrower does not even ask eBay for them, and no notice with an order number of the owner stands in its bell', async () => {
    await inside(BORROWER, () => runOrdersPoll())
    expect({ asked: asked.orders, notices: (await rowsOf(BORROWER)).notices }).toEqual({ asked: ['borrower-EBAY'], notices: 0 })
  })
  it('a caller that names the lent account is refused before anything is read, in words', async () => {
    const { ebayOrdersService } = await import('./ebay-orders.service.js')
    const answer = await inside(BORROWER, () => ebayOrdersService.syncEbayOrders('owner-EBAY'))
    expect(answer).toMatchObject({ status: 'FAILED', ordersFetched: 0, errors: [{ error: expect.stringContaining('belongs to another business') }] })
    expect(asked.orders).toEqual([])
  })
  it('money of eBay: the borrower asks for its own account only, and writes nothing', async () => {
    const day = new Date()
    await inside(BORROWER, () => syncEbayFinancialEvents(day, day))
    expect([asked.money, (await rowsOf(BORROWER)).money]).toEqual([['borrower-EBAY'], 0])
    await inside(OWNER, () => syncEbayFinancialEvents(day, day))
    expect([asked.money, (await rowsOf(OWNER)).money, (await rowsOf(BORROWER)).money]).toEqual([['borrower-EBAY', 'owner-EBAY'], 1, 0])
  })
  it('orders of Etsy: a lent shop cannot be switched on in the borrower, so its job reads nothing', async () => {
    await expect(inside(BORROWER, () => activateEtsyIngest('owner-ETSY'))).rejects.toThrow()
    await inside(BORROWER, () => pollEtsyReceipts())
    expect([asked.etsy, (await rowsOf(BORROWER)).orders]).toEqual([[], 0])
  })
  it('A+ content and Brand Story', async () => {
    await inside(BORROWER, () => readAplusNow())
    expect([asked.aplus, await inside(BORROWER, () => db().aplusRead.count())]).toEqual([[], 0])
    await inside(OWNER, () => readAplusNow())
    expect(asked.aplus).toEqual(['owner-AMAZON'])
  })
})
