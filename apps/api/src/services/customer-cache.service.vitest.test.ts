/**
 * Orders find their buyer (2026-12-24), on a real PostgreSQL with the production schema and every business policy.
 *
 * `ensureCustomerForOrder` used `require('crypto')` in an ES module: under `node dist/index.js` every new order failed and
 * the importers only logged it. Every other test mocks this service, so nothing saw it. Made-up addresses (public repo).
 */
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { withWorkspace } from '../lib/workspace-context.js'

vi.mock('../utils/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('./order-risk.service.js', () => ({ applyOrderRiskScore: vi.fn(async () => undefined) }))

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))

import { ensureCustomerForOrder, linkAndRefreshCustomerForOrder, linkOrdersWithoutCustomer } from './customer-cache.service.js'
import { applyOrderRiskScore } from './order-risk.service.js'

const A = 'buyers_alpha'
const B = 'buyers_bravo'
const within = <T>(workspaceId: string, work: () => Promise<T>) =>
  withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client

let serial = 0
const order = (workspaceId: string, email: string, status = 'DELIVERED') => within(workspaceId, () => db().order.create({
  data: { channel: 'SHOPIFY', channelOrderId: `buyer-${++serial}`, totalPrice: 25, currencyCode: 'EUR', customerName: 'Test Buyer', customerEmail: email, shippingAddress: {}, status: status as never },
}))
const orderNow = (workspaceId: string, id: string) => within(workspaceId, () => db().order.findUniqueOrThrow({ where: { id } }))
const customers = (workspaceId: string) => within(workspaceId, () => db().customer.findMany({ orderBy: { email: 'asc' } }))

describe('an order finds its buyer', () => {
  beforeAll(async () => {
    database = await formulaDatabase()
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    for (const id of [A, B]) {
      await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [id])
    }
  }, 120_000)
  afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })
  beforeEach(() => { vi.clearAllMocks() })

  it('uses nothing that an ES module does not have', () => {
    expect(readFileSync(new URL('./customer-cache.service.ts', import.meta.url), 'utf8')).not.toMatch(/\brequire\(/)
  })

  it('links two orders of one buyer to one customer and counts them', async () => {
    const first = await order(A, 'One.Buyer@example.com')
    const second = await order(A, 'one.buyer@example.com')
    await within(A, async () => { await linkAndRefreshCustomerForOrder(first.id); await linkAndRefreshCustomerForOrder(second.id) })
    const [customer] = await customers(A)
    expect((await orderNow(A, first.id)).customerId).toBe(customer.id)
    expect((await orderNow(A, second.id)).customerId).toBe(customer.id)
    expect(customer).toMatchObject({ email: 'one.buyer@example.com', totalOrders: 2 })
  })

  it('gives two businesses with the same buyer one customer each', async () => {
    const inB = await order(B, 'one.buyer@example.com')
    await expect(within(B, () => ensureCustomerForOrder(inB.id))).resolves.toMatch(/^cust_/)
    expect((await customers(B)).map(c => c.email)).toEqual(['one.buyer@example.com'])
    expect((await customers(B))[0].id).not.toBe((await customers(A))[0].id)
  })

  it('leaves an order without an e-mail alone', async () => {
    const hidden = await order(A, '')
    await expect(within(A, () => ensureCustomerForOrder(hidden.id))).resolves.toBeNull()
  })

  it('🔴 a private sale of last month stays private: only an order that has not left takes the tax data of its buyer', async () => {
    const taxed = async (id: string) => { const o = await orderNow(A, id); return [o.partitaIva, o.fiscalKind] }
    const old = await order(A, 'anna@example.com'), waits = await order(A, 'anna@example.com', 'PROCESSING'), printed = await order(A, 'anna@example.com', 'PROCESSING')
    await within(A, async () => {
      await db().customer.create({ data: { id: 'anna', email: 'anna@example.com', partitaIva: '12345678903', fiscalKind: 'B2B' } })
      await db().fiscalInvoice.create({ data: { orderId: printed.id, invoiceNumber: '00001/2026', fiscalYear: 2026, sequenceNumber: 1 } as never })
      // Read again from the channel: the old one is linked and keeps its words.
      for (const { id } of [old, waits, printed]) expect(await ensureCustomerForOrder(id)).toBe('anna')
    })
    expect([await taxed(old.id), await taxed(waits.id), await taxed(printed.id)]).toEqual([[null, null], ['12345678903', 'B2B'], [null, null]])
    // The nightly catch-up gives tax data to nobody, not even to an open order.
    const missed = await order(A, 'anna@example.com', 'PROCESSING')
    await within(A, () => linkOrdersWithoutCustomer())
    expect([(await orderNow(A, missed.id)).customerId, ...await taxed(missed.id)]).toEqual(['anna', null, null])
  })

  it('links the orders that were missed, once, without a risk score for old sales', async () => {
    const missed = await order(A, 'late@example.com')
    await order(A, '')
    await expect(within(A, () => linkOrdersWithoutCustomer())).resolves.toEqual({ linked: 1, failed: 0 })
    const linked = await orderNow(A, missed.id)
    expect((await customers(A)).find(c => c.id === linked.customerId)).toMatchObject({ email: 'late@example.com', totalOrders: 1 })
    expect(applyOrderRiskScore).not.toHaveBeenCalled()
    await expect(within(A, () => linkOrdersWithoutCustomer())).resolves.toEqual({ linked: 0, failed: 0 })
  })
})
