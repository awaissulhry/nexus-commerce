import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

/**
 * The refund cap holds under a race (MCP full control 07, lead ruling 2026-10-02), on a REAL PostgreSQL as the
 * restricted runtime login with row security on, as production runs.
 *
 * A refund may not exceed what is still refundable on its order: what the order paid less the active refunds of ALL
 * its returns. The database's Refund_oneActivePerReturn index keeps one refund per RETURN, but two returns of one order
 * are two rows: two refunds at the same moment both read "nothing refunded yet" and both pass. The fix locks the order
 * row (SELECT … FOR UPDATE) for the check and the Refund insert, in one transaction.
 *
 * The race is FORCED, not hoped for: a third connection holds a SHARE lock on "Refund", so no refund row can be
 * written until both callers are blocked (before the fix: both on the insert, each having read the same total; after
 * it: the first on the insert, the second on the order's row lock). Then the lock goes. Every id and name is invented.
 *
 * Run: node scripts/run-real-postgres-tests.mjs (it starts a throwaway PostgreSQL 17 and sets NEXUS_TEST_CONCURRENT_PG_URL).
 */
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', () => ({
  default: new Proxy({}, { get: (_target, property) => {
    const client = state.db?.client
    if (!client) throw new Error(`refund-cap-postgres: no database (needs NEXUS_TEST_CONCURRENT_PG_URL); read "${String(property)}"`)
    const value = client[property]
    return typeof value === 'function' ? value.bind(client) : value
  } }),
}))
vi.mock('../credit-note.service.js', () => ({ assignCreditNoteNumber: vi.fn(async () => null) }))
// 24 December 2026 — two "Send again" presses at once (last test): eBay shows no refund, and counts what it is asked.
const ebay = vi.hoisted(() => ({ sent: 0 }))
vi.mock('./channel-refunds-read.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), readChannelRefunds: async () => ({ ok: true, refunds: [], refundedCents: 0 }) }))
vi.mock('./refund-publisher.service.js', async (importOriginal) => ({ ...(await importOriginal<object>()), publishRefundToChannel: async () => ({ outcome: 'OK', channelRefundId: `sent-${++ebay.sent}` }) }))
vi.mock('../audit-log.service.js', () => ({ auditLogService: { write: vi.fn(async () => undefined) } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { issueRefund } from './issue-refund.service.js'
import { retryRefund } from './retry.service.js'
import { confirmRefundPaid } from './settle-refund.service.js'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const log = { warn: () => undefined, error: () => undefined }
const who = { userId: null, ip: null }
const returns: string[] = []
let orderId = ''

/** Runs `calls` at once; nothing can write a Refund until every call is blocked on a lock. */
async function forcedRace<T>(calls: Array<() => Promise<T>>): Promise<T[]> {
  const locker = await state.db.pool.connect()
  let running: Array<Promise<{ value: T } | { error: unknown }>> = []
  let released = false
  try {
    await locker.query('BEGIN')
    await locker.query('LOCK TABLE "Refund" IN SHARE MODE')
    running = calls.map(call => scoped(call).then(value => ({ value }), error => ({ error })))
    let waiting = 0
    const deadline = Date.now() + 40_000
    while (waiting < calls.length && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 25))
      const { rows } = await state.db.pool.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'`, [state.db.name])
      waiting = rows[0].n
    }
    const forced = waiting === calls.length
    await locker.query(forced ? 'COMMIT' : 'ROLLBACK')
    released = true
    const settled = await Promise.all(running)
    if (!forced) throw new Error(`The race was not forced: ${waiting} of ${calls.length} refunds were blocked before the lock was released.`)
    for (const outcome of settled) if ('error' in outcome) throw outcome.error
    return settled.map(outcome => (outcome as { value: T }).value)
  } finally {
    if (!released) {
      await locker.query('ROLLBACK').catch(() => undefined)
      await Promise.all(running)
    }
    locker.release()
  }
}

describe.skipIf(!concurrentDatabaseUrl())(`refund cap under a race (needs ${CONCURRENT_PG_ENV})`, () => {
  beforeAll(async () => {
    state.db = await concurrentDatabase()
    await scoped(async () => {
      const order = await prisma.order.create({ data: {
        channel: 'EBAY', channelOrderId: 'TEST-CAP-RACE', marketplace: 'IT', status: 'DELIVERED', currencyCode: 'EUR', totalPrice: '100.00',
        customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville' }, purchaseDate: new Date(),
      } as never })
      orderId = order.id
      for (const key of ['A', 'B', 'C']) {
        returns.push((await prisma.return.create({ data: { orderId, channel: 'EBAY', rmaNumber: `TEST-CAP-RMA-${key}`, status: 'RECEIVED' } as never })).id)
      }
    })
  }, 120_000)
  afterAll(async () => { await state.db?.close() }, 60_000)

  it('two refunds of 60.00 on two returns of a 100.00 order at the same moment: one goes through, the other is refused', async () => {
    const answers = await forcedRace(returns.slice(0, 2).map((id) => () => issueRefund(id, { refundCents: 6000, skipChannelPush: true }, null, who, log)))
    expect(answers.map((a) => a.status).sort()).toEqual([200, 400])
    expect(answers.find((a) => a.status === 400)!.body).toMatchObject({ code: 'OVER_REFUNDABLE', refundableCents: 4000 })
    const { rows } = await state.db.pool.query(`SELECT COALESCE(SUM(f."amountCents"), 0)::int AS total, count(*)::int AS n FROM "Refund" f JOIN "Return" r ON r.id = f."returnId" WHERE r."orderId" = $1`, [orderId])
    expect(rows[0]).toEqual({ total: 6000, n: 1 })
  }, 60_000)

  it('what is left can still be refunded, and no more', async () => {
    expect((await scoped(() => issueRefund(returns[2], { refundCents: 4001, skipChannelPush: true }, null, who, log))).status).toBe(400)
    expect((await scoped(() => issueRefund(returns[2], { refundCents: 4000, skipChannelPush: true }, null, who, log))).status).toBe(200)
  }, 60_000)

  /** A return of its own order whose refund of 50.00 got no answer 20 minutes ago. */
  const unanswered = (key: string) => scoped(async () => {
    const at = new Date(Date.now() - 20 * 60_000)
    const order = await prisma.order.create({ data: {
      channel: 'EBAY', channelOrderId: `TEST-RETRY-${key}`, marketplace: 'IT', status: 'DELIVERED', currencyCode: 'EUR', totalPrice: '50.00',
      customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: { city: 'Testville' }, purchaseDate: new Date(),
    } as never })
    return (await prisma.return.create({ data: {
      orderId: order.id, channel: 'EBAY', rmaNumber: `TEST-RETRY-RMA-${key}`, status: 'RECEIVED', refundStatus: 'CHANNEL_UNKNOWN', refundCents: 5000,
      refunds: { create: [{ amountCents: 5000, channel: 'EBAY', channelStatus: 'UNKNOWN', createdAt: at, attempts: { create: [{ outcome: 'UNKNOWN', attemptedAt: at }] } }] },
    } as never })).id
  })

  it('two "Send again" of one refund without an answer at the same moment: the money goes once', async () => {
    const id = await unanswered('A')
    const results = await forcedRace([1, 2].map(() => () => retryRefund(id, { force: true })))
    expect(results.map((r) => r.outcome).sort()).toEqual(['OK', 'REFUSED'])
    expect(ebay.sent).toBe(1)
    const { rows } = await state.db.pool.query(`SELECT "channelStatus"::text AS s FROM "Refund" WHERE "returnId" = $1 ORDER BY "createdAt"`, [id])
    expect(rows.map((r: { s: string }) => r.s)).toEqual(['FAILED', 'POSTED'])
  }, 60_000)

  it('"Send again" and "I have paid it" at the same moment: one of them wins, one refund is paid', async () => {
    const id = await unanswered('B')
    const before = ebay.sent
    const [sent, confirmed] = await forcedRace<any>([() => retryRefund(id, { force: true }), () => confirmRefundPaid(id, {}, who, log)])
    const { rows } = await state.db.pool.query(`SELECT count(*)::int AS n FROM "Refund" WHERE "returnId" = $1 AND "channelStatus"::text = 'POSTED'`, [id])
    expect(rows[0].n).toBe(1)
    // Either the money was sent and nothing was confirmed by hand, or a person's word stands and nothing was sent.
    expect([sent.outcome, ebay.sent - before]).toEqual(sent.outcome === 'OK' ? ['OK', 1] : ['REFUSED', 0])
    expect(confirmed.status === 200 || confirmed.status === 409).toBe(true)
  }, 60_000)
})
