/**
 * One FBA SKU set on a REAL PostgreSQL: a SKU sold on FBA keeps its Amazon lane when it has run out there, and the supply
 * status, the FBA send quantity (the SKUs, the proposals, the runs) and the alerts all see the same SKUs.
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

const WS = 'nexus_legacy_workspace'
const DAY = 86_400_000
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)

type Listing = { market?: string; method?: 'FBA' | 'FBM' | null; status?: string; published?: boolean; closed?: boolean; external?: string | null; offer?: 'FBA' | 'FBM'; channel?: string }

describe.skipIf(!serverUrl)(`the FBA SKU set on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let status: typeof import('../supply/supply-status.service.js')
  let send: typeof import('./fba-send-qty.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  const ids: Record<string, string> = {}
  let own = '', fba = ''

  /** 200 in our own warehouse, 2 a day sold on Amazon, nothing at Amazon unless `atAmazon`. */
  const sku = async (name: string, listings: Listing[], o: { atAmazon?: number; own?: number; method?: 'FBA' | 'FBM' } = {}) => {
    const id = ids[name] = randomUUID()
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "fulfillmentMethod", "updatedAt") VALUES ($1,$2,$3,$3,10,0,$4,now())`, [id, WS, name, o.method ?? null])
    const level = (at: string, n: number) => q(`INSERT INTO "StockLevel" (id, "workspaceId", "locationId", "productId", quantity, reserved, available, "lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`, [randomUUID(), WS, at, id, n])
    await level(own, o.own ?? 200)
    if (o.atAmazon !== undefined) await level(fba, o.atAmazon)
    for (let d = 1; d <= 30; d++) {
      await q(`INSERT INTO "DailySalesAggregate" (id, "workspaceId", sku, channel, marketplace, day, "unitsSold", "updatedAt") VALUES ($1,$2,$3,'AMAZON','IT',$4::date,2,now())`,
        [randomUUID(), WS, name, new Date(Date.now() - d * DAY).toISOString().slice(0, 10)])
    }
    for (const l of listings) {
      const lid = randomUUID(), market = l.market ?? 'IT', channel = l.channel ?? 'AMAZON'
      await q(`INSERT INTO "ChannelListing" (id,"workspaceId","productId","channelMarket",channel,region,marketplace,"listingStatus","isPublished","fulfillmentMethod","offerClosedAt","externalListingId","updatedAt")
               VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8,$9,$10,$11,now())`,
        [lid, WS, id, `${channel}_${market}`, channel, market, l.status ?? 'ACTIVE', l.published ?? true, l.method === undefined ? 'FBA' : l.method, l.closed ? new Date() : null, l.external === undefined ? `B0${lid.slice(0, 8)}` : l.external])
      if (l.offer) await q(`INSERT INTO "Offer" (id,"workspaceId","channelListingId","fulfillmentMethod",sku,"isActive","updatedAt") VALUES ($1,$2,$3,$4,$5,true,now())`, [randomUUID(), WS, lid, l.offer, name])
    }
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 6 })
    status = await import('../supply/supply-status.service.js')
    send = await import('./fba-send-qty.service.js')
    own = randomUUID(); fba = randomUUID()
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Main',now())`, [own, WS])
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "servesMarketplaces", "updatedAt") VALUES ($1,$2,'AMAZON_FBA','AMAZON-EU-FBA','Amazon EU',ARRAY['IT','DE'],now())`, [fba, WS])
    // Sold on FBA.
    await sku('YES-SOLD-OUT', [{}])
    await sku('YES-SOLD-OUT-ROW-0', [{ status: 'INACTIVE' }], { atAmazon: 0 })
    await sku('YES-TWO-MARKETS', [{ market: 'DE', method: 'FBM' }, { market: 'IT' }])
    await sku('YES-PRODUCT-MARK', [{ method: null }], { method: 'FBA' })
    await sku('YES-OFFER-FBA', [{ method: 'FBM', offer: 'FBA' }])
    await sku('YES-OTHER-CHANNEL-OFFER', [{}, { channel: 'EBAY', method: 'FBM', offer: 'FBM' }])
    await sku('YES-STOCK', [], { atAmazon: 300 })
    await sku('YES-ON-ITS-WAY', [])
    await q(`INSERT INTO "FbaInventoryDetail" (id,"workspaceId","productId",sku,"marketplaceId","fulfillmentCenterId",condition,quantity,"rawData","lastSyncedAt","updatedAt") VALUES ($1,$2,$3,'YES-ON-ITS-WAY','APJ6JRA9NG5V4','ALL','INBOUND',6,'{"shipped":6}'::jsonb,now(),now())`, [randomUUID(), WS, ids['YES-ON-ITS-WAY']])
    // Not sold on FBA.
    await sku('NO-FBM', [{ method: 'FBM' }])
    await sku('NO-FBM-ROW-0', [{ method: 'FBM' }], { atAmazon: 0 })
    await sku('NO-ENDED', [{ status: 'ENDED' }])
    await sku('NO-CLOSED', [{ closed: true }])
    await sku('NO-DRAFT', [{ status: 'DRAFT', external: null }])
    await sku('NO-UNPUBLISHED', [{ published: false }])
    await sku('NO-OFFER-FBM', [{ offer: 'FBM' }])
    await sku('NO-LISTING', [])
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  const yes = () => Object.keys(ids).filter((k) => k.startsWith('YES')).sort()

  it('sold out at Amazon, nothing on the way, stock at our warehouse, no Offer: Out on the Amazon lane, and the next step sends', async () => {
    const { status: s } = await inBusiness(() => status.getSupplyStatus(ids['YES-SOLD-OUT']!))
    expect(s.where.own).toMatchObject({ level: 'OK', units: 200 })
    expect(s.where.fba).toMatchObject({ level: 'OUT', units: 0, rule: '0 sellable' })
    expect(s).toMatchObject({ level: 'OUT', where: { which: 'FBA' } })
    expect(s.next).toMatchObject({ page: 'outbound', words: expect.stringMatching(/^Send \d+ to Amazon$/) })
  }, 60_000)

  it('the Amazon lane: only for a SKU sold on FBA', async () => {
    const read = await inBusiness(() => status.readSupplyStatuses())
    expect(read.warnings).toEqual([])
    expect(read.statuses.filter((s) => s.where.fba).map((s) => s.sku).sort()).toEqual(yes())
  }, 60_000)

  it('the send quantity sees the same SKUs, with no ids and with ids', async () => {
    const all = await inBusiness(() => send.computeFbaSendQty({}))
    expect(all.rows.map((r) => r.sku).sort()).toEqual(yes())
    const asked = await inBusiness(() => send.computeFbaSendQty({ productIds: Object.values(ids) }))
    expect(asked.rows.map((r) => r.sku).sort()).toEqual(yes())
  }, 60_000)

  it('a SKU the stock read names is listed too, without any other FBA sign: no number to trust, never "not sold on FBA"', async () => {
    const run = randomUUID()
    await q(`INSERT INTO "CronRun" (id, "workspaceId", "jobName", "startedAt", "finishedAt", status, "outputSummary") VALUES ($1,$2,'amazon-inventory-sync',now(),now(),'SUCCESS',$3)`, [run, WS, `marketplace=M fetched=9 updated=0 errors=1 unmatched=0 unknown=0 notRead=PART:${ids['NO-LISTING']}`])
    try {
      for (const query of [{}, { productIds: Object.values(ids) }]) {
        const { rows } = await inBusiness(() => send.computeFbaSendQty(query))
        expect(rows.map((r) => r.sku).sort()).toEqual([...yes(), 'NO-LISTING'].sort())
        expect(rows.find((r) => r.sku === 'NO-LISTING')).toMatchObject({ sendQty: null, skip: { code: 'AMAZON_NOT_READ' } })
      }
      const { status: s } = await inBusiness(() => status.getSupplyStatus(ids['NO-LISTING']!))
      expect(s.where).toMatchObject({ which: 'OWN', fba: null, fbaNotRead: 'Amazon number is only a part: two seller SKUs' })
    } finally {
      await q(`DELETE FROM "CronRun" WHERE id = $1`, [run])
    }
  }, 60_000)

  it('go-live sends no flood: the first sweep stores the levels, its events send nothing, and a second sweep is quiet', async () => {
    const { recheckSupplyNow } = await import('../supply/supply-change.service.js')
    const { sendSupplyAlerts } = await import('../supply/supply-alert-sender.service.js')
    expect(await inBusiness(() => recheckSupplyNow(null))).toBeGreaterThanOrEqual(yes().length - 1)
    const events = await q(`SELECT "eventId" AS id, type, payload FROM "EventOutbox" WHERE type = 'supply.status_changed' AND "workspaceId" = $1 ORDER BY "createdAt"`, [WS])
    expect(events.some((e) => e.payload.sku === 'YES-SOLD-OUT' && e.payload.to.level === 'OUT')).toBe(true)
    const results: string[] = []
    for (const e of events) results.push((await inBusiness(() => sendSupplyAlerts(e as never))).result)
    expect(results[0]).toBe('seeded')
    expect(new Set(results.slice(1))).toEqual(new Set(['before-seed']))
    expect(await q('SELECT 1 FROM "SupplyAlertDelivery"')).toEqual([])
    expect(await inBusiness(() => recheckSupplyNow(null))).toBe(0)
  }, 60_000)
})
