/**
 * The real Amazon fee shares are kept for an hour (`getCachedReferralResolver`, for the nightly profit). 🔴 One business never
 * counts with the shares of another: the nightly job runs for every business in one process, one after the other. Until
 * 24 December 2026 the second one got the shares of the first. PGlite with the production policies; every number is made up.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { getCachedReferralResolver } from './amazon-real-fees.service.js'

const A = LEGACY_WORKSPACE_ID, B = 'test_business_two'
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
/** One sold line of 100 in Italy, and what Amazon took of it. */
const sold = (workspaceId: string, fee: number) => inside(workspaceId, async () => {
  const id = `order-${workspaceId}`
  await database.client.order.create({ data: { id, channel: 'AMAZON', channelOrderId: id, marketplace: 'IT', status: 'SHIPPED', totalPrice: '100', currencyCode: 'EUR', customerName: 'Prova', customerEmail: '', shippingAddress: {}, purchaseDate: new Date(), items: { create: [{ sku: 'T-1', quantity: 1, price: '100' }] } } as never })
  await database.client.financialTransaction.create({ data: { orderId: id, transactionType: 'Order', status: 'Released', transactionDate: new Date(), amount: '100', grossRevenue: '100', netRevenue: String(100 - fee), amazonFee: String(fee) } as never })
})
const share = (workspaceId: string) => inside(workspaceId, async () => (await getCachedReferralResolver()).resolve(null, 'IT').pct)

beforeAll(async () => {
  database = await formulaDatabase()
  await database.db.exec(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ('${B}', 'Second business', 'active', 'test', '${B}', now())`)
  await sold(A, 15); await sold(B, 8)
}, 60_000)
afterAll(async () => { await database?.close() })

it('🔴 each business gets its own shares, also right after the other one; its own are kept', async () => {
  expect([await share(A), await share(B)]).toEqual([0.15, 0.08])
  await inside(A, () => database.client.financialTransaction.updateMany({ data: { amazonFee: '30' } }))
  expect([await share(A), await share(B)]).toEqual([0.15, 0.08])
})
