import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

/**
 * Two reads of Amazon's money records at the same moment (the nightly one and a person's "read these days again") write
 * each record once. On a REAL PostgreSQL as the restricted runtime login with row security on, as production runs.
 *
 * The race is FORCED: a third connection holds a SHARE lock on "FinancialTransaction", so nobody can write until both
 * reads are blocked: without the order's row lock both on the insert, each having seen no row; with it the first on the
 * insert and the second on the order. Then the lock goes. Every id is invented; Amazon is a mock.
 *
 * Run: node scripts/run-real-postgres-tests.mjs (it starts a throwaway PostgreSQL 17 and sets NEXUS_TEST_CONCURRENT_PG_URL).
 */
const state = vi.hoisted(() => ({ db: null as any, events: { orderEvents: [] as unknown[], refundEvents: [] as unknown[] } }))
vi.mock('@nexus/database', () => ({
  default: new Proxy({}, { get: (_target, property) => {
    const client = state.db?.client
    if (!client) throw new Error(`amazon-money-records-race: no database (needs NEXUS_TEST_CONCURRENT_PG_URL); read "${String(property)}"`)
    const value = client[property]
    return typeof value === 'function' ? value.bind(client) : value
  } }),
}))
vi.mock('./marketplaces/amazon.service.js', () => ({ AmazonService: class { isConfigured = async () => true; fetchFinancialEvents = async () => state.events } }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../test-support/concurrent-database.js'
import { syncFinancialEvents } from './amazon-financial-events.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const read = () => scoped(() => syncFinancialEvents(new Date('2026-10-01'), new Date('2026-10-31')))

describe.skipIf(!concurrentDatabaseUrl())(`two reads at once (needs ${CONCURRENT_PG_ENV})`, () => {
  beforeAll(async () => {
    state.db = await concurrentDatabase()
    await scoped(() => prisma.order.create({ data: { channel: 'AMAZON', channelOrderId: 'TEST-RACE', marketplace: 'IT', status: 'DELIVERED', totalPrice: '61.00', currencyCode: 'EUR', customerName: 'Test', customerEmail: 't@example.test', shippingAddress: {} } as never }))
  }, 180_000)
  afterAll(async () => { await state.db?.close() }, 60_000)

  it('🔴 two reads at the same moment write each record once', async () => {
    const back = (value: number) => ({ AmazonOrderId: 'TEST-RACE', PostedDate: '2026-10-20T10:00:00Z', ShipmentItemAdjustmentList: [{ ItemChargeAdjustmentList: [{ ChargeType: 'Principal', ChargeAmount: { CurrencyCode: 'EUR', CurrencyAmount: -value } }] }] })
    state.events = { orderEvents: [], refundEvents: [back(10), back(10)] }
    const locker = await state.db.pool.connect()
    let forced = false
    let running: Array<ReturnType<typeof read>> = []
    try {
      await locker.query('BEGIN')
      await locker.query('LOCK TABLE "FinancialTransaction" IN SHARE MODE')
      running = [read(), read()]
      const deadline = Date.now() + 40_000
      while (!forced && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25))
        forced = (await state.db.pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'`, [state.db.name])).rows[0].n === 2
      }
    } finally {
      await locker.query('COMMIT')
      locker.release()
    }
    const answers = await Promise.all(running)
    expect(forced, 'both reads were blocked before the lock went').toBe(true)
    expect(answers.map((a) => a.txCreated).sort()).toEqual([0, 2])
    expect(await scoped(() => prisma.financialTransaction.count({ where: { transactionType: 'Refund' } }))).toBe(2)
  }, 90_000)
})
