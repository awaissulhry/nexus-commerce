/**
 * One piece comes back once (25 December 2026), on a REAL multi-connection PostgreSQL.
 *
 * Before: the pieces that are in a return already were counted before the write, without a lock. Two people (or two tabs) who
 * made a return of the same piece at the same moment both read "none yet": two returns for one piece, and both went into stock.
 * Now the order lines are locked and counted again in the transaction that writes the return. The same for a parcel without a
 * paper that a person ties to an order.
 *
 * The race is FORCED: a third connection keeps every new return waiting until both callers stand still. Every id is invented.
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway PostgreSQL); SKIPS without it.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { withWorkspace } from '../../lib/workspace-context.js'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../audit-log.service.js', () => ({ auditLogService: { write: vi.fn(async () => undefined) } }))

const WS = 'nexus_legacy_workspace'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const who = { userId: null, ip: null }
const log = { warn: () => undefined, error: () => undefined }

describe.skipIf(!concurrentDatabaseUrl())(`one piece comes back once (needs ${CONCURRENT_PG_ENV})`, () => {
  const id: Record<string, string> = {}
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
  const anOrder = async (pieces: number) => {
    const [order, line] = [randomUUID(), randomUUID()]
    await q(`INSERT INTO "Order" (id, "workspaceId", channel, "channelOrderId", marketplace, status, "totalPrice", "customerName", "customerEmail", "shippingAddress", "updatedAt") VALUES ($1,$2,'EBAY',$3,'IT','DELIVERED',100,'Test Buyer','buyer@example.test','{}',now())`, [order, WS, `TEST-LINES-${order.slice(0, 8)}`])
    await q(`INSERT INTO "OrderItem" (id, "workspaceId", "orderId", "productId", sku, quantity, price, "externalLineItemId", "updatedAt") VALUES ($1,$2,$3,$4,'TEST-SKU-LINES',$5,100,$1,now())`, [line, WS, order, id.product, pieces])
    return { order, line }
  }
  const inReturns = async (line: string) => Number((await q<{ n: string }>(`SELECT COALESCE(SUM(i.quantity), 0) AS n FROM "ReturnItem" i JOIN "Return" r ON r.id = i."returnId" WHERE i."orderItemId" = $1 AND r.status <> 'REJECTED'`, [line]))[0].n)

  /** Runs `calls` at once; `statement` keeps them waiting until all of them stand still. */
  async function forced<T>(statement: string, calls: Array<() => Promise<T>>): Promise<T[]> {
    const holder = await database.pool.connect()
    let done = false
    try {
      await holder.query('BEGIN')
      await holder.query(statement)
      const running = calls.map((call) => inBusiness(call))
      running.forEach((r) => r.catch(() => undefined))
      let waiting = 0
      for (const end = Date.now() + 40_000; waiting < calls.length && Date.now() < end;) {
        await new Promise((resolve) => setTimeout(resolve, 25))
        waiting = Number((await q<{ n: string }>(`SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`))[0].n)
      }
      await holder.query('COMMIT')
      done = true
      expect(waiting, 'both callers stood still before the lock went').toBe(calls.length)
      return await Promise.all(running)
    } finally {
      if (!done) await holder.query('ROLLBACK').catch(() => undefined)
      holder.release()
    }
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    id.product = randomUUID()
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "updatedAt") VALUES ($1,$2,'TEST-SKU-LINES','Test jacket',100,now())`, [id.product, WS])
  }, 120_000)
  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('two people make a return of the only piece at the same moment: one return, and the other one is told', async () => {
    const { returnFromOrder } = await import('./desk/find.js')
    const { order, line } = await anOrder(1)
    const answers = await forced('LOCK TABLE "Return" IN SHARE MODE', [1, 2].map(() => () => returnFromOrder({ orderId: order, items: [{ orderItemId: line, quantity: 1 }], here: true }, randomUUID(), who, log)))
    expect(answers.map((a) => a.ok).sort()).toEqual([false, true])
    expect(answers.find((a) => !a.ok)).toMatchObject({ status: 400, code: 'TOO_MANY', error: 'TEST-SKU-LINES: the order has 1, and 1 is in a return already. None is left. No return was made.' })
    expect(await inReturns(line)).toBe(1)
  }, 60_000)

  it('two pieces: both people get their return', async () => {
    const { returnFromOrder } = await import('./desk/find.js')
    const { order, line } = await anOrder(2)
    const answers = await forced('LOCK TABLE "Return" IN SHARE MODE', [1, 2].map(() => () => returnFromOrder({ orderId: order, items: [{ orderItemId: line, quantity: 1 }] }, randomUUID(), who, log)))
    expect(answers.map((a) => a.ok)).toEqual([true, true])
    expect(await inReturns(line)).toBe(2)
  }, 60_000)

  it('the same press sent twice at once is one return, and both answers name it', async () => {
    const { returnFromOrder } = await import('./desk/find.js')
    const { order, line } = await anOrder(1)
    const key = randomUUID()
    const answers = await forced('LOCK TABLE "Return" IN SHARE MODE', [1, 2].map(() => () => returnFromOrder({ orderId: order, items: [{ orderItemId: line, quantity: 1 }] }, key, who, log)))
    expect(answers.map((a) => a.ok)).toEqual([true, true])
    expect(new Set(answers.map((a) => (a.body as { id: string }).id)).size).toBe(1)
    expect(await inReturns(line)).toBe(1)
  }, 60_000)

  it('two parcels without a paper are tied to one order at the same moment: its only piece is counted once', async () => {
    const { matchOrder, parcelWithoutPaper } = await import('./desk/find.js')
    const { order, line } = await anOrder(1)
    const parcels = await inBusiness(() => Promise.all([1, 2].map(async () => ((await parcelWithoutPaper({ productId: id.product }, randomUUID(), who)).body as { id: string }).id)))
    const answers = await forced('LOCK TABLE "ReturnItem" IN SHARE MODE', parcels.map((parcel) => () => matchOrder(parcel, order, who)))
    expect(answers.map((a) => a.ok)).toEqual([true, true])
    expect(await inReturns(line)).toBe(1)
  }, 60_000)
})
