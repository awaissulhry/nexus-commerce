/**
 * 🔴 The eBay returns of a lent account ("may publish") come in only at the business that owns the account.
 *
 * The borrower may send its own listings to the account, so it sees it and can get its key. The returns job read "every active
 * account", so it also asked for the owner's returns; a return with a SKU was then written into the borrower, with the buyer's words.
 * Orders and money rows never get there: the writer and the database refuse them, and that is held here too.
 * The real policies, the real lending row, the real key; eBay is a stand-in. Every name and number is made up.
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const asked = vi.hoisted(() => ({ amazon: [] as string[], money: [] as string[], orders: [] as string[] }))
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return { addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, readinessQueue: queue, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null } }
})
vi.mock('./sp-api-reports.service.js', () => ({ fetchSpApiReport: async ({ accountId }: { accountId?: string }) => { asked.amazon.push(accountId ?? 'its own main account'); return { payload: '' } } }))
vi.mock('./gateway/ebay.js', async (original) => ({ ...(await original<object>()), ebaySend: async (connectionId: string) => {
  asked.orders.push(connectionId)
  const orders = connectionId !== 'owner' ? [] : [{ orderId: '12-34567-89012', creationDate: new Date().toISOString(), orderPaymentStatus: 'PAID', orderFulfillmentStatus: 'NOT_STARTED', buyer: { username: 'buyer_of_the_owner' }, pricingSummary: { total: { value: '20.00', currency: 'EUR' } },
    lineItems: [{ lineItemId: '10001', sku: 'TEST-SKU', title: 'Jacket', quantity: 1, lineItemCost: { value: '20.00', currency: 'EUR' } }] }]
  return new Response(JSON.stringify({ orders }), { status: 200 })
} }))
vi.mock('./cx/connectors/ebay/client.js', async (original) => ({ ...(await original<object>()), ebayFetch: async (connectionId: string) => {
  asked.money.push(connectionId)
  const transactions = connectionId !== 'owner' ? [] : [{ transactionId: 'TX-1', transactionType: 'SALE', transactionStatus: 'PAYOUT', transactionDate: new Date().toISOString(), orderId: '12-34567-89012', amount: { value: '20.00', currency: 'EUR' }, totalFeeAmount: { value: '2.00', currency: 'EUR' } }]
  return new Response(JSON.stringify({ transactions, total: transactions.length }), { status: 200 })
} }))
import { runOrdersPoll } from '../jobs/ebay-orders-sync.job.js'
import { syncEbayFinancialEvents } from './ebay-financial-events.service.js'
import { activateEtsyIngest } from './etsy/receipt-ingest.js'
import { pollAmazonReturns } from './amazon-returns/ingest.service.js'
import { pollEbayReturns } from './ebay-returns/ingest.service.js'

process.env.NEXUS_CREDENTIAL_ENC_KEY = randomBytes(32).toString('base64')
const { encryptCredentials } = await import('../lib/crypto.js')
const { getAccessToken } = await import('./cx/token.service.js')
const OWNER = LEGACY_WORKSPACE_ID, BORROWER = 'test_business_two'
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const account = async (workspaceId: string, id: string, channelType = 'EBAY') => {
  const later = new Date(Date.now() + 86_400_000), key = await encryptCredentials({ accessToken: `key-of-${id}`, refreshToken: 'test-refresh', accessTokenExpiresAt: later.toISOString(), refreshTokenExpiresAt: later.toISOString() })
  await inside(workspaceId, () => db().channelConnection.create({ data: { id, channelType, managedBy: 'oauth', authStatus: 'connected', isActive: true, isPrimary: true, externalAccountId: `seller-${id}`, credentialsEnc: key.blob, credentialsKeyId: key.keyId, accessTokenExpiresAt: later } }))
}
const rows = (workspaceId: string) => inside(workspaceId, async () => ({ orders: await db().order.count() as number, returns: await db().return.count() as number, money: await db().financialTransaction.count() as number, holds: await db().stockReservation.count() as number, movements: await db().stockMovement.count() as number }))
/** eBay's answer to "open returns", for the account whose key asks. */
const ebayReturns = (members: object[]) => {
  const keys: string[] = []
  return { keys, fetchImpl: (async (_url: string, init: { headers: Record<string, string> }) => { const key = init.headers.Authorization.replace('Bearer ', ''); keys.push(key); return new Response(JSON.stringify({ members: key === 'key-of-owner' ? members : [] }), { status: 200 }) }) as never }
}
const withSku = { returnId: '501', state: 'RETURN_REQUESTED', creationInfo: { creationDate: '2026-12-10T09:00:00.000Z', reason: 'WRONG_SIZE', comments: 'Words of a buyer', item: { itemId: '110', transactionId: 'T-1', sku: 'TEST-SKU', quantity: 1 } } }

let before: string | undefined
beforeAll(async () => {
  before = process.env.NEXUS_WORKSPACES_ENABLED
  process.env.NEXUS_WORKSPACES_ENABLED = '1'
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${BORROWER}', 'Second business', 'active', 'test', '${BORROWER}', now())`)
  await account(OWNER, 'owner'); await account(OWNER, 'owner-amazon', 'AMAZON'); await account(OWNER, 'owner-etsy', 'ETSY'); await account(BORROWER, 'borrower')
  for (const connectionId of ['owner', 'owner-amazon', 'owner-etsy']) await inside(OWNER, () => db().channelAccountGrant.create({ data: { connectionId, workspaceId: BORROWER, ownerWorkspaceId: OWNER, mode: 'publish', grantedByUserId: 'test' } }))
}, 120_000)
afterAll(async () => {
  delete process.env.NEXUS_CREDENTIAL_ENC_KEY
  if (before === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = before
  await database?.close()
})
beforeEach(() => { for (const list of Object.values(asked)) list.length = 0 })

describe('a lent account', () => {
  it('the borrower sees it and gets its key: without that the tests below prove nothing', async () => {
    expect(await inside(BORROWER, () => getAccessToken('owner'))).toBe('key-of-owner')
  })
  it('🔴 its returns are read and written only by the owner', async () => {
    const ebay = ebayReturns([withSku])
    await inside(BORROWER, () => pollEbayReturns({ fetchImpl: ebay.fetchImpl }))
    expect({ asked: ebay.keys, returns: (await rows(BORROWER)).returns }).toEqual({ asked: ['key-of-borrower'], returns: 0 })
    await inside(OWNER, () => pollEbayReturns({ fetchImpl: ebay.fetchImpl }))
    expect({ owner: (await rows(OWNER)).returns, borrower: (await rows(BORROWER)).returns }).toEqual({ owner: 1, borrower: 0 })
  })
  it('its orders never reach the borrower: no order, no hold, no movement of stock', async () => {
    await inside(BORROWER, () => runOrdersPoll())
    expect(await rows(BORROWER)).toMatchObject({ orders: 0, holds: 0, movements: 0 })
    await inside(OWNER, () => runOrdersPoll())
    expect([(await rows(OWNER)).orders, (await rows(BORROWER)).orders]).toEqual([1, 0])
  })
  it('its money rows never reach the borrower', async () => {
    const day = new Date()
    await inside(BORROWER, () => syncEbayFinancialEvents(day, day))
    await inside(OWNER, () => syncEbayFinancialEvents(day, day))
    expect([asked.money, (await rows(OWNER)).money, (await rows(BORROWER)).money]).toEqual([['borrower', 'owner'], 1, 0])
  })
  it('returns of a lent Amazon account: the job names no account, so each business reads its own main one', async () => {
    await inside(BORROWER, () => pollAmazonReturns())
    expect([...new Set(asked.amazon)]).toEqual(['its own main account'])
  })
  it('orders of a lent Etsy shop: the shop cannot be switched on in the borrower', async () => {
    await expect(inside(BORROWER, () => activateEtsyIngest('owner-etsy'))).rejects.toThrow()
  })
})
