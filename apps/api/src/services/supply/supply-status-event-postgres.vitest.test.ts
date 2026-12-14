/**
 * FBA v3 FB-4 — supply.status_changed on a REAL PostgreSQL, through the workspace-scoped client: FB-3's real status
 * read, the last event read back from EventOutbox (DISTINCT ON subject, this business only), a stock movement's
 * post-commit hook, and a failing recheck that leaves the movement committed.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue,
    searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})
// Detached display refresh, outside what this file checks; it would otherwise race teardown.
vi.mock('../product-read-cache.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../product-read-cache.service.js')>()),
  productReadCacheService: { refresh: vi.fn(async () => undefined) },
}))

const WS = 'nexus_legacy_workspace'
const OTHER_WS = `sce-other-${randomUUID().slice(0, 8)}`
const DAY = 86_400_000
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)

describe.skipIf(!serverUrl)(`supply.status_changed on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let change: typeof import('./supply-change.service.js')
  let movement: typeof import('../stock-movement.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)
  const dayAgo = (n: number) => new Date(today.getTime() - n * DAY).toISOString().slice(0, 10)
  let own = '', crit = '', ok = ''
  const events = async (productId: string) =>
    (await q(`SELECT payload FROM "EventOutbox" WHERE type = 'supply.status_changed' AND "workspaceId" = $1 AND subject = $2 ORDER BY "occurredAt", "createdAt"`, [WS, productId])).map((r) => r.payload)

  const product = async (sku: string, stock: number, perDay: number) => {
    const id = randomUUID()
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "updatedAt") VALUES ($1,$2,$3,$3,10,$4,now())`, [id, WS, sku, stock])
    await q(`INSERT INTO "StockLevel" (id, "workspaceId", "locationId", "productId", quantity, reserved, available, "lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`, [randomUUID(), WS, own, id, stock])
    for (let d = 1; d <= 30; d++) {
      await q(`INSERT INTO "DailySalesAggregate" (id, "workspaceId", sku, channel, marketplace, day, "unitsSold", "updatedAt") VALUES ($1,$2,$3,'EBAY','IT',$4::date,$5,now())`,
        [randomUUID(), WS, sku, dayAgo(d), perDay])
    }
    return id
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    delete process.env.NEXUS_DISABLE_SUPPLY_STATUS
    database = await concurrentDatabase({ maxConnections: 6 })
    change = await import('./supply-change.service.js')
    movement = await import('../stock-movement.service.js')
    own = randomUUID()
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Main',now())`, [own, WS])
    // 2 units at 1 a day: cover 2 d ≤ ½ lead time → CRITICAL. 60 units at 1 a day: OK.
    crit = await product('SCE-CRIT', 2, 1)
    ok = await product('SCE-OK', 60, 1)
    // Another business's event on the OK product's id: never read as this business's last event.
    await q(`INSERT INTO "EventOutbox" (id, "workspaceId", "eventId", type, context, subject, "correlationId", source, payload, "occurredAt") VALUES ($1,$2,$3,'supply.status_changed','fulfillment',$4,$5,'test',$6,now())`,
      [randomUUID(), OTHER_WS, randomUUID(), ok, randomUUID(), JSON.stringify({ productId: ok, sku: 'X', from: null, to: { level: 'OUT', nextPage: 'replenishment', nextWords: 'x' }, cause: 'movement', at: new Date().toISOString() })])
  }, 180_000)

  afterAll(async () => {
    change?.setSupplyChangeDeps(null)
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('first run: the at-risk SKU publishes (from = null), the OK one stays silent; a second run publishes nothing', async () => {
    expect(await inBusiness(() => change.recheckSupplyNow(null, 'recompute'))).toBe(1)
    const [first] = await events(crit)
    expect(first).toMatchObject({ productId: crit, sku: 'SCE-CRIT', from: null, to: { level: 'CRITICAL', nextPage: 'replenishment' }, cause: 'recompute' })
    expect(await events(ok)).toEqual([])

    const last = await inBusiness(() => change.readLastSupplyStatuses(database.client as never, [crit, ok]))
    expect(last.get(crit)).toEqual({ level: 'CRITICAL', nextPage: 'replenishment' })
    expect(last.has(ok)).toBe(false) // the other business's row is not ours

    expect(await inBusiness(() => change.recheckSupplyNow([crit, ok], 'recompute'))).toBe(0)
  }, 60_000)

  it('a stock movement rechecks after its commit: CRITICAL → OK publishes once, cause movement', async () => {
    await inBusiness(() => movement.applyStockMovement({ productId: crit, locationId: own, change: 58, reason: 'MANUAL_ADJUSTMENT', actor: 'test' }))
    expect(await events(crit)).toHaveLength(1) // debounced: nothing yet
    await inBusiness(() => change.flushSupplyRechecks())
    const all = await events(crit)
    expect(all).toHaveLength(2)
    expect(all[1]).toMatchObject({ from: { level: 'CRITICAL', nextPage: 'replenishment' }, to: { level: 'OK', nextPage: null }, cause: 'movement' })
  }, 60_000)

  it('a failing recheck never breaks the movement: the stock is written, nothing is published', async () => {
    change.setSupplyChangeDeps({ readStatuses: async () => { throw new Error('injected status read failure') } })
    try {
      await expect(inBusiness(() => movement.applyStockMovement({ productId: crit, locationId: own, change: -58, reason: 'MANUAL_ADJUSTMENT', actor: 'test' }))).resolves.toBeTruthy()
      await expect(inBusiness(() => change.flushSupplyRechecks())).resolves.toBeUndefined()
    } finally {
      change.setSupplyChangeDeps(null)
    }
    expect((await q(`SELECT available FROM "StockLevel" WHERE "productId" = $1 AND "locationId" = $2`, [crit, own]))[0]!.available).toBe(2)
    expect(await events(crit)).toHaveLength(2)
  }, 60_000)
})
