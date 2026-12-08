import { appendFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

/**
 * SAFE-4 (Bulk Operations) — one bulk save locks its products once, in order, and holds them only briefly: a sale
 * never fails because of a bulk save. Needs a REAL multi-connection PostgreSQL (`scripts/run-real-postgres-tests.mjs`):
 * on PGlite's one connection a lock wait cannot happen, so this would pass whatever the code does.
 *
 * 🔴 WHAT THIS GUARDS.
 *   1. Every stock writer locks its products FIRST, sorted by id (`lockProductStock`). A bulk save took the same locks one
 *      unit at a time, in the order of its units, and held them to its commit. Here the save runs its families in
 *      REVERSE id order, and a stock writer locks the part's first and last products (sorted, as `lockProductStock` does)
 *      once the save holds the last one. Before SAFE-4: a deadlock, the save killed and run again. Now the save took every
 *      product at its start, so the stock writer waits once, holding nothing.
 *   2. Measured (lead ruling): a 400-product price fill held its products for 15–18 s, and every sale on them failed
 *      after the stock writer's 5 s. A part is now at most 25 such products: next to 5 real sales (`applyStockMovement`)
 *      every sale and every price lands, and the save runs once.
 *   3. One family of any size is one part (the studio's save): 60 variations are accepted.
 *   4. 26 products in two families are refused whole (422 `CASCADE_PART_TOO_BIG`), by the save and by the reach count.
 * Every id is invented.
 */
const state = vi.hoisted(() => ({ db: null as any, saveAttempts: 0 }))
vi.mock('@nexus/database', () => ({
  default: new Proxy({}, { get: (_target, property) => {
    const client = state.db?.client
    if (!client) throw new Error(`bulk-save-lock-order-postgres: no database (needs NEXUS_TEST_CONCURRENT_PG_URL); read "${String(property)}"`)
    const value = client[property]
    return typeof value === 'function' ? value.bind(client) : value
  } }),
}))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { outboundSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, readinessQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null }, addJobSafely: vi.fn(async () => undefined) }
})
// Each attempt of the bulk save's own transaction (a deadlock victim or a lost race runs it again) is counted: its
// transaction is the one with the save's 120 s bound.
vi.mock('../../lib/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/database-context.js')>()
  return { ...actual, inDatabaseTransaction: (<T>(client: never, work: () => Promise<T>, options?: { timeoutMs?: number }) =>
    actual.inDatabaseTransaction(client, options?.timeoutMs === 120_000 ? () => { state.saveAttempts++; return work() } : work, options as never)) as typeof actual.inDatabaseTransaction }
})
vi.mock('../outbound-enqueue.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../outbound-enqueue.js')>()), fireOutboundJobs: vi.fn(async () => undefined) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { applyProductBulkSave, BULK_SAVE_MAX_CASCADE_PRODUCTS, BulkSaveError, countProductBulkSaveReach, type BulkSaveUnit } from './bulk-save.service.js'
import { applyStockMovement } from '../stock-movement.service.js'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const context = { formulaCascade: false, logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } } as never
/** The ruling's limit, written out: `BULK_SAVE_MAX_CASCADE_PRODUCTS` is pinned to it in the last test. */
const LIMIT = 25
const pad = (n: number) => String(n).padStart(3, '0')
/** Part family `n`'s two variations (the parent holds no listing); ids sort as the families do. */
const kids = (n: number) => [`lo-${pad(n)}-a`, `lo-${pad(n)}-b`]
/** The 25-product part: families 12 → 0 in REVERSE id order (12 has one variation in the part), the opposite of every stock writer. */
const PART = [kids(12)[0], ...Array.from({ length: 12 }, (_, i) => 11 - i).flatMap(n => kids(n))]
const units = (ids: string[], value: number): BulkSaveUnit[] => ids.map(id => ({ key: `MASTER::${id}`, changes: [{ id, field: 'basePrice', value, target: 'master' } as never] }))
const bigKids = Array.from({ length: 60 }, (_, i) => `big-${pad(i)}`)
const twoKids = ['two-a', 'two-b'].flatMap(root => Array.from({ length: 13 }, (_, i) => `${root}-${pad(i)}`))
/** A measured time: printed, and kept in the file `SAFE4_TIMES` names (the runner prints nothing of a passing run). */
const note = (line: string) => { console.log(line); if (process.env.SAFE4_TIMES) appendFileSync(process.env.SAFE4_TIMES, `${line}\n`) }
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await state.db.pool.query(sql, params)).rows as T[]
const priced = async (ids: string[], value: number) => Number((await q<{ n: string }>(`SELECT count(*)::text AS n FROM "Product" WHERE id = ANY($1::text[]) AND "basePrice" = $2`, [ids, value]))[0].n)

/** Is this product row locked by someone else right now (a `FOR NO KEY UPDATE NOWAIT` that cannot get it)? */
async function lockedElsewhere(productId: string): Promise<boolean> {
  const client = await state.db.pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(`SELECT id FROM "Product" WHERE id = $1 FOR NO KEY UPDATE NOWAIT`, [productId])
    return false
  } catch (error) {
    if ((error as { code?: string }).code === '55P03') return true
    throw error
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    client.release()
  }
}

describe.skipIf(!concurrentDatabaseUrl())(`SAFE-4 — one bulk save locks its products once, in order, briefly (needs ${CONCURRENT_PG_ENV})`, () => {
  let locationId = ''
  beforeAll(async () => {
    state.db = await concurrentDatabase({ maxConnections: 24 })
    await scoped(async () => {
      await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'DE', name: 'Germany', currency: 'EUR', region: 'EU', language: 'de', languages: ['de'] } })
      const ebay = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'safe4', isActive: true, isPrimary: true, externalAccountId: 'FAKE-EBAY' } as never })).id
      const families: Array<[string, string[]]> = [
        ...Array.from({ length: 13 }, (_, n) => [`lo-${pad(n)}`, kids(n)] as [string, string[]]),
        ['big', bigKids], ['two-a', twoKids.slice(0, 13)], ['two-b', twoKids.slice(13)],
      ]
      await prisma.product.createMany({ data: families.map(([root]) => ({ id: root, sku: root.toUpperCase(), name: root, basePrice: 10, isParent: true })) })
      await prisma.product.createMany({ data: families.flatMap(([root, members]) => members.map(id => ({ id, sku: id.toUpperCase(), name: id, basePrice: 10, parentId: root, totalStock: 50 }))) })
      const variations = families.flatMap(([, members]) => members)
      // Every variation has a live eBay DE listing that follows the master price: the cascade has real work.
      await prisma.channelListing.createMany({ data: variations.map(productId => ({ id: `l-${productId}`, productId, channel: 'EBAY', channelMarket: 'EBAY_DE', marketplace: 'DE', region: 'EU',
        channelConnectionId: ebay, externalListingId: `ITEM-${productId}`, listingStatus: 'ACTIVE', isPublished: true, price: 10, masterPrice: 10, followMasterPrice: true, pricingRule: 'FIXED' })) as never })
      locationId = (await prisma.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Main' } as never })).id
      await prisma.stockLevel.createMany({ data: variations.map(productId => ({ locationId, productId, quantity: 50, reserved: 0, available: 50 })) as never })
    })
  }, 240_000)
  afterAll(async () => { await state.db?.close() }, 60_000)

  it(`a ${LIMIT}-product price part next to a stock writer that locks two of its products: no deadlock, the save runs once`, async () => {
    const first = kids(0)[0], last = kids(12)[0]
    expect(PART).toHaveLength(LIMIT)
    state.saveAttempts = 0
    const save = scoped(() => applyProductBulkSave({ operationId: 'part-1', units: units(PART, 11) }, context))
    // Wait until the save holds the part's LAST product (its first unit before SAFE-4, its first lock now).
    const t0 = Date.now()
    while (!(await lockedElsewhere(last))) {
      if (Date.now() - t0 > 30_000) throw new Error('the save never locked the last product')
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    // A stock writer's first statement, exactly as `lockProductStock` sends it: both products, sorted, in one go.
    const writer = (async () => {
      const client = await state.db.pool.connect()
      try {
        await client.query('BEGIN')
        await client.query(`SET LOCAL lock_timeout = '90s'`)
        await client.query(`SELECT id FROM "Product" WHERE id = ANY($1::text[]) ORDER BY id COLLATE "C" FOR NO KEY UPDATE`, [[first, last]])
        await client.query(`UPDATE "Product" SET "totalStock" = "totalStock" - 1 WHERE id = ANY($1::text[])`, [[first, last]])
        await client.query('COMMIT')
        return null
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        return (error as { code?: string }).code ?? String(error)
      } finally {
        client.release()
      }
    })()
    const [result, writerError] = await Promise.all([save, writer])

    // No deadlock: the stock writer was not killed (40P01), and the save ran once (a killed save runs again).
    expect(writerError).toBeNull()
    expect(state.saveAttempts).toBe(1)
    expect(result.failed, JSON.stringify(result.units.find(u => u.status !== 200))).toBe(0)
    expect(await priced(PART, 11)).toBe(PART.length)
    expect((await q<{ totalStock: number }>(`SELECT "totalStock" FROM "Product" WHERE id = ANY($1::text[]) ORDER BY id`, [[first, last]])).map(row => row.totalStock)).toEqual([49, 49])
  }, 240_000)

  it(`the ${LIMIT}-product part next to 5 real sales across it: every sale and every price lands, the save runs once`, async () => {
    const sold = [kids(0)[1], kids(5)[0], kids(11)[1], kids(12)[0], kids(1)[0]]
    state.saveAttempts = 0
    const started = Date.now()
    const save = scoped(() => applyProductBulkSave({ operationId: 'part-2', units: units(PART, 12) }, context)).then(result => ({ result, ms: Date.now() - started }))
    await new Promise(resolve => setTimeout(resolve, 20))
    const sales = await Promise.allSettled(sold.map(productId => scoped(() => applyStockMovement({ productId, locationId, change: -1, reason: 'ORDER_PLACED' }))))
    const { result, ms } = await save
    note(`[SAFE-4] a ${PART.length}-product price part (${PART.length} listings) saved in ${ms} ms next to ${sold.length} sales`)

    const refused = sales.flatMap(sale => sale.status === 'rejected' ? [`${(sale.reason as { code?: string }).code ?? ''} ${String((sale.reason as Error).message ?? sale.reason).replace(/\s+/g, ' ').slice(-240)}`] : [])
    expect(refused).toEqual([])
    expect(result.failed, JSON.stringify(result.units.find(u => u.status !== 200))).toBe(0)
    expect(state.saveAttempts).toBe(1)
    expect(await priced(PART, 12)).toBe(PART.length)
    const levels = await q<{ quantity: number }>(`SELECT quantity FROM "StockLevel" WHERE "productId" = ANY($1::text[])`, [sold])
    expect(levels.map(level => level.quantity)).toEqual(sold.map(() => 49))
  }, 240_000)

  it('one family of any size is one part: 60 variations are accepted (the studio\'s save does not change)', async () => {
    const started = Date.now()
    const result = await scoped(() => applyProductBulkSave({ operationId: 'big', units: units(bigKids, 13) }, context))
    note(`[SAFE-4] one family of ${bigKids.length} variations saved in ${Date.now() - started} ms`)
    expect(result.failed, JSON.stringify(result.units.find(u => u.status !== 200))).toBe(0)
    expect(await priced(bigKids, 13)).toBe(bigKids.length)
  }, 240_000)

  it(`${LIMIT + 1} products in two families are refused whole, by the save and by the reach count`, async () => {
    expect(BULK_SAVE_MAX_CASCADE_PRODUCTS).toBe(LIMIT)
    expect(twoKids).toHaveLength(LIMIT + 1)
    const refusal = {
      code: 'CASCADE_PART_TOO_BIG',
      error: 'This change sends prices or shared text to the listings of 26 products in 2 families. One change may do that for at most 25 products, or for one family of any size. Nothing was saved. Split it into smaller changes.',
      limit: 25, products: 26, families: 2, nothingSaved: true,
    }
    for (const run of [applyProductBulkSave, countProductBulkSaveReach]) {
      const error = await scoped(() => run({ units: units(twoKids, 14) }, context)).then(() => null, (e: unknown) => e)
      expect(error).toBeInstanceOf(BulkSaveError)
      expect((error as BulkSaveError).statusCode).toBe(422)
      expect((error as BulkSaveError).details).toEqual(refusal)
    }
    expect(await priced(twoKids, 10)).toBe(twoKids.length)
    expect(Number((await q<{ n: string }>(`SELECT count(*)::text AS n FROM "OutboundSyncQueue" WHERE "productId" = ANY($1::text[])`, [twoKids]))[0].n)).toBe(0)
  }, 240_000)
})
