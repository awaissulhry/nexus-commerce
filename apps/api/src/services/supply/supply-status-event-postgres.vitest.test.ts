/**
 * FBA v3 FB-4 — supply.status_changed on a REAL PostgreSQL, through the workspace-scoped client: FB-3's real status
 * read, the last event read back from EventOutbox (DISTINCT ON subject, this business only), a stock movement's
 * post-commit hook, and a failing recheck that leaves the movement committed. FB-4b (O10a): the last state in
 * SupplyStatusLast — written in the publish's transaction, a recovery after the outbox pruned the risk event still
 * publishes "back to OK", a first-seen OK gets a silent row, an outbox event from before the table becomes the row, and
 * another business cannot read the row.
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

// The whole Amazon read of the supply status fails while `fbaDown`.
let fbaDown = false
vi.mock('../replenishment/fba-send-qty.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../replenishment/fba-send-qty.service.js')>()
  return { ...real, computeFbaSendQty: (...a: Parameters<typeof real.computeFbaSendQty>) => (fbaDown ? Promise.reject(new Error('injected FBA read failure')) : real.computeFbaSendQty(...a)) }
})

const WS = 'nexus_legacy_workspace'
const OTHER_WS = `sce-other-${randomUUID().slice(0, 8)}`
const DAY = 86_400_000
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const inOther = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: OTHER_WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)

describe.skipIf(!serverUrl)(`supply.status_changed on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let change: typeof import('./supply-change.service.js')
  let movement: typeof import('../stock-movement.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)
  const dayAgo = (n: number) => new Date(today.getTime() - n * DAY).toISOString().slice(0, 10)
  let own = '', crit = '', ok = '', back = ''
  const backEventId = randomUUID()
  const rowOf = async (productId: string) =>
    (await q(`SELECT level, "nextPage", "eventId", "publishedAt" FROM "SupplyStatusLast" WHERE "workspaceId" = $1 AND "productId" = $2`, [WS, productId]))[0]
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
    // Published before SupplyStatusLast existed: an outbox event, no row.
    back = await product('SCE-BACK', 2, 1)
    await q(`INSERT INTO "EventOutbox" (id, "workspaceId", "eventId", type, context, subject, "correlationId", source, payload, "occurredAt") VALUES ($1,$2,$3,'supply.status_changed','fulfillment',$4,$5,'test',$6,now() - interval '1 day')`,
      [randomUUID(), WS, backEventId, back, randomUUID(), JSON.stringify({ productId: back, sku: 'SCE-BACK', from: null, to: { level: 'CRITICAL', nextPage: 'replenishment', nextWords: 'x' }, cause: 'movement', at: new Date().toISOString() })])
    await q(`INSERT INTO "Workspace" (id, name, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, 'Other business fixture', 'test', $1, now())`, [OTHER_WS])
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
    expect(last.get(crit)).toMatchObject({ level: 'CRITICAL', nextPage: 'replenishment', source: 'row', updatedAt: expect.any(Date) })
    expect(last.get(ok)).toMatchObject({ level: 'OK', nextPage: null, source: 'row' }) // its silent row; never the other business's OUT event

    expect(await inBusiness(() => change.recheckSupplyNow([crit, ok], 'recompute'))).toBe(0)
  }, 60_000)

  it('SupplyStatusLast: the published SKU has its event id, the first-seen OK a silent row, the pre-table event became the row', async () => {
    const [published] = await q(`SELECT "eventId" FROM "EventOutbox" WHERE type = 'supply.status_changed' AND "workspaceId" = $1 AND subject = $2`, [WS, crit])
    expect(await rowOf(crit)).toMatchObject({ level: 'CRITICAL', nextPage: 'replenishment', eventId: published!.eventId })
    expect((await rowOf(crit))!.publishedAt).toBeInstanceOf(Date)
    expect(await rowOf(ok)).toMatchObject({ level: 'OK', nextPage: null, eventId: null, publishedAt: null })
    expect(await rowOf(back)).toMatchObject({ level: 'CRITICAL', nextPage: 'replenishment', eventId: backEventId })
    expect(await events(back)).toHaveLength(1) // only the pre-table one: same state, nothing new published
  }, 60_000)

  it('row-level security: another business cannot read the row', async () => {
    const theirs = await inOther(() => change.readLastSupplyStatuses(database.client as never, [crit, back]))
    expect(theirs.size).toBe(0)
    const viaModel = await inOther(() => (database.client as unknown as { supplyStatusLast: { findMany: (a: unknown) => Promise<unknown[]> } })
      .supplyStatusLast.findMany({ where: { productId: { in: [crit, ok, back] } } }))
    expect(viaModel).toEqual([])
    // Raw SQL with no business filter at all: only the row policy stands between them and our rows.
    const raw = (c: unknown) => (c as { $queryRaw: (s: TemplateStringsArray) => Promise<Array<{ n: bigint }>> }).$queryRaw`SELECT count(*)::bigint AS n FROM "SupplyStatusLast"`
    expect(Number((await inOther(() => raw(database.client)))[0]!.n)).toBe(0)
    expect(Number((await inBusiness(() => raw(database.client)))[0]!.n)).toBeGreaterThanOrEqual(3)
    const ours = await inBusiness(() => change.readLastSupplyStatuses(database.client as never, [crit, ok, back]))
    expect([...ours.keys()].sort()).toEqual([crit, ok, back].sort())
  }, 60_000)

  it('a stock movement rechecks after its commit: CRITICAL → OK publishes Back to OK once, even after the outbox pruned the risk event', async () => {
    // The risk lasted longer than EVENT_OUTBOX_RETENTION_DAYS: its event is gone, only the row remembers CRITICAL.
    await q(`DELETE FROM "EventOutbox" WHERE type = 'supply.status_changed' AND "workspaceId" = $1 AND subject = $2`, [WS, crit])
    await inBusiness(() => movement.applyStockMovement({ productId: crit, locationId: own, change: 58, reason: 'MANUAL_ADJUSTMENT', actor: 'test' }))
    expect(await events(crit)).toHaveLength(0) // debounced: nothing yet
    await inBusiness(() => change.flushSupplyRechecks())
    const all = await events(crit)
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ from: { level: 'CRITICAL', nextPage: 'replenishment' }, to: { level: 'OK', nextPage: null }, cause: 'movement' })
    expect(await rowOf(crit)).toMatchObject({ level: 'OK', nextPage: null })

    // Redelivery: the same check again publishes nothing.
    expect(await inBusiness(() => change.recheckSupplyNow([crit], 'movement'))).toBe(0)
    expect(await events(crit)).toHaveLength(1)
  }, 60_000)

  it('an Amazon number not read: no Amazon level, no event; readable again: the first level has from = null, the next change is real', async () => {
    const fbaPool = randomUUID()
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "updatedAt") VALUES ($1,$2,'AMAZON_FBA','AMAZON-EU-FBA','FBA',now())`, [fbaPool, WS])
    const ids: string[] = []
    for (const n of [1, 2, 3]) {
      const id = await product(`SCE-FBA-${n}`, 500, 1)
      ids.push(id)
      await q(`INSERT INTO "StockLevel" (id, "workspaceId", "locationId", "productId", quantity, reserved, available, "lastUpdatedAt") VALUES ($1,$2,$3,$4,0,0,0,now())`, [randomUUID(), WS, fbaPool, id])
      await q(`INSERT INTO "ChannelListing" (id, "workspaceId", "productId", channel, marketplace, region, "channelMarket", "listingStatus", "isPublished", "fulfillmentMethod", "externalListingId", "updatedAt") VALUES ($1,$2,$3,'AMAZON','IT','IT','AMAZON_IT','ACTIVE',true,'FBA',$4,now())`, [randomUUID(), WS, id, `ASIN-${n}`])
      for (let d = 1; d <= 30; d++) {
        await q(`INSERT INTO "DailySalesAggregate" (id, "workspaceId", sku, channel, marketplace, day, "unitsSold", "updatedAt") VALUES ($1,$2,$3,'AMAZON','IT',$4::date,1,now())`, [randomUUID(), WS, `SCE-FBA-${n}`, dayAgo(d)])
      }
    }
    const runs: string[] = []
    const run = async (summary: string, status = 'SUCCESS') => {
      await new Promise((done) => setTimeout(done, 5)) // startedAt has milliseconds: two runs never share one
      runs.push(randomUUID())
      await q(`INSERT INTO "CronRun" (id, "workspaceId", "jobName", "startedAt", "finishedAt", status, "outputSummary") VALUES ($1,$2,'amazon-inventory-sync',clock_timestamp() at time zone 'utc',clock_timestamp() at time zone 'utc',$3,$4)`, [runs.at(-1), WS, status, summary])
    }
    const levels = async () => Promise.all(ids.map(async (id) => (await rowOf(id))?.level ?? null))
    const read = async () => { const { readSupplyStatuses } = await import('./supply-status.service.js'); return (await inBusiness(() => readSupplyStatuses({ productIds: ids }))).statuses }

    // The last levels stored before: OK. Then a read names them, and one later read fails.
    for (const id of ids) await q(`INSERT INTO "SupplyStatusLast" ("workspaceId", id, "productId", level, "updatedAt") VALUES ($1,$2,$3,'OK',clock_timestamp() at time zone 'utc')`, [WS, randomUUID(), id])
    await run(`marketplace=M fetched=9 updated=0 errors=3 unmatched=0 unknown=0 notRead=TWO_SKUS:${ids.join(',')}`)
    await run('marketplace=M fetched=0 updated=0 errors=1 unmatched=0 unknown=1')
    for (const s of await read()) expect(s.where).toMatchObject({ which: 'OWN', fba: null, fbaNotRead: 'Amazon number not read: two seller SKUs' })
    expect(await inBusiness(() => change.recheckSupplyNow(ids, 'amazon_inventory'))).toBe(0)
    expect(await levels()).toEqual(['OK', 'OK', 'OK'])

    // A good read without them: all three are Out at Amazon, as first levels.
    await run('marketplace=M fetched=9 updated=3 errors=0 unmatched=0')
    for (const s of await read()) expect(s).toMatchObject({ level: 'OUT', where: { which: 'FBA' } })
    expect(await inBusiness(() => change.recheckSupplyNow(ids, 'amazon_inventory'))).toBe(3)
    for (const id of ids) expect((await events(id)).map((e) => e.from)).toEqual([null])
    expect(await levels()).toEqual(['OUT', 'OUT', 'OUT'])

    // The next change is a change again.
    await q(`UPDATE "StockLevel" SET quantity = 60, available = 60 WHERE "locationId" = $1 AND "productId" = $2`, [fbaPool, ids[0]])
    expect(await inBusiness(() => change.recheckSupplyNow(ids, 'amazon_inventory'))).toBe(1)
    expect((await events(ids[0]!)).at(-1)).toMatchObject({ from: { level: 'OUT' } })
  }, 60_000)

  it('the whole Amazon read fails for one check: 18 SKUs Out at Amazon get no false Back to OK and nothing after it; our own drop still alerts', async () => {
    const pool = (await q(`SELECT id FROM "StockLocation" WHERE type = 'AMAZON_FBA' AND "workspaceId" = $1`, [WS]))[0]!.id as string
    const ids: string[] = []
    for (let n = 1; n <= 19; n++) {
      const id = await product(`SCE-DOWN-${n}`, 500, 1)
      ids.push(id)
      const units = n === 19 ? 900 : 0
      await q(`INSERT INTO "StockLevel" (id, "workspaceId", "locationId", "productId", quantity, reserved, available, "lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`, [randomUUID(), WS, pool, id, units])
      await q(`INSERT INTO "ChannelListing" (id, "workspaceId", "productId", channel, marketplace, region, "channelMarket", "listingStatus", "isPublished", "fulfillmentMethod", "externalListingId", "updatedAt") VALUES ($1,$2,$3,'AMAZON','IT','IT','AMAZON_IT','ACTIVE',true,'FBA',$4,now())`, [randomUUID(), WS, id, `DOWN-${n}`])
    }
    const out = ids.slice(0, 18), drop = ids[18]!
    await inBusiness(() => change.recheckSupplyNow(ids, 'amazon_inventory'))
    const before = await Promise.all(out.map(rowOf))
    expect(before.map((r) => r!.level)).toEqual(out.map(() => 'OUT'))
    expect((await rowOf(drop))!.level).not.toBe('OUT')

    await q(`UPDATE "StockLevel" SET quantity = 0, available = 0 WHERE "locationId" = $1 AND "productId" = $2`, [own, drop])
    fbaDown = true
    try {
      expect(await inBusiness(() => change.recheckSupplyNow(ids, 'recompute'))).toBe(1)
    } finally {
      fbaDown = false
    }
    expect((await events(drop)).at(-1)).toMatchObject({ to: { level: 'OUT' } })
    expect(await Promise.all(out.map(rowOf))).toEqual(before)

    // It reads again: the levels are the ones before, so there is no burst either.
    expect(await inBusiness(() => change.recheckSupplyNow(out, 'recompute'))).toBe(0)
    for (const id of out) expect(await events(id)).toHaveLength(1)
  }, 120_000)

  it('a failing recheck never breaks the movement: the stock is written, nothing is published', async () => {
    change.setSupplyChangeDeps({ readStatuses: async () => { throw new Error('injected status read failure') } })
    try {
      await expect(inBusiness(() => movement.applyStockMovement({ productId: crit, locationId: own, change: -58, reason: 'MANUAL_ADJUSTMENT', actor: 'test' }))).resolves.toBeTruthy()
      await expect(inBusiness(() => change.flushSupplyRechecks())).resolves.toBeUndefined()
    } finally {
      change.setSupplyChangeDeps(null)
    }
    expect((await q(`SELECT available FROM "StockLevel" WHERE "productId" = $1 AND "locationId" = $2`, [crit, own]))[0]!.available).toBe(2)
    expect(await events(crit)).toHaveLength(1)
    expect(await rowOf(crit)).toMatchObject({ level: 'OK' }) // the row did not move without an event
  }, 60_000)
})
