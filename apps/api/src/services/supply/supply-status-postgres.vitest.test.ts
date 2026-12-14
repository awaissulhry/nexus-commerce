/**
 * FBA v3 FB-3 — the supply status and the supply story on a REAL PostgreSQL, through the workspace-scoped client:
 * Replenishment's suggestion feeds the OWN lane, the FBA send read feeds the FBA lane, every level comes from the one
 * ladder, and another business's rows are never seen. The story merges its sources, pages by cursor, and names a source
 * that failed while still answering the rest.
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

const WS = 'nexus_legacy_workspace'
const OTHER_WS = `sup-other-${randomUUID().slice(0, 8)}`
const DAY = 86_400_000
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)

describe.skipIf(!serverUrl)(`supply status on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let status: typeof import('./supply-status.service.js')
  let story: typeof import('./supply-story.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  const today = new Date()
  today.setUTCHours(0, 0, 0, 0)
  const dayAgo = (n: number) => new Date(today.getTime() - n * DAY).toISOString().slice(0, 10)
  const ids: Record<string, string> = {}
  let own = '', fba = ''

  const product = async (key: string, sku: string, extra: { lowStockThreshold?: number; ws?: string } = {}) => {
    const id = randomUUID()
    ids[key] = id
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "totalStock", "lowStockThreshold", "updatedAt") VALUES ($1,$2,$3,$4,10,0,$5,now())`,
      [id, extra.ws ?? WS, sku, `Product ${sku}`, extra.lowStockThreshold ?? 10])
    return id
  }
  const level = (productId: string, locationId: string, quantity: number, ws = WS) =>
    q(`INSERT INTO "StockLevel" (id, "workspaceId", "locationId", "productId", quantity, reserved, available, "lastUpdatedAt") VALUES ($1,$2,$3,$4,$5,0,$5,now())`,
      [randomUUID(), ws, locationId, productId, quantity])
  /** `perDay` units every day of the last 30 (so σ = 0 and the reorder point is speed × lead). */
  const sales = async (sku: string, channel: string, perDay: number, days = 30, ws = WS) => {
    for (let d = 1; d <= days; d++) {
      await q(`INSERT INTO "DailySalesAggregate" (id, "workspaceId", sku, channel, marketplace, day, "unitsSold", "updatedAt") VALUES ($1,$2,$3,$4,'IT',$5::date,$6,now())`,
        [randomUUID(), ws, sku, channel, dayAgo(d), perDay])
    }
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 6 })
    status = await import('./supply-status.service.js')
    story = await import('./supply-story.service.js')

    own = randomUUID(); fba = randomUUID()
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-MAIN','Main',now())`, [own, WS])
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "servesMarketplaces", "updatedAt") VALUES ($1,$2,'AMAZON_FBA','AMAZON-EU-FBA','Amazon EU',ARRAY['IT'],now())`, [fba, WS])

    // OUT own: 0 sellable at our warehouse, 1 a day on eBay.
    await product('out', 'SUP-OUT'); await level(ids.out!, own, 0); await sales('SUP-OUT', 'EBAY', 1)
    // FBA critical: own 200 (cover 101 d, OK), Amazon 3 at 2 a day → FBA cover 1 d ≤ 4.5.
    await product('fba', 'SUP-FBA'); await level(ids.fba!, own, 200); await level(ids.fba!, fba, 3); await sales('SUP-FBA', 'AMAZON', 2)
    // OVER: 500 at 0.1 a day.
    await product('over', 'SUP-OVER'); await level(ids.over!, own, 500); await sales('SUP-OVER', 'EBAY', 3, 1)
    // LOW with a late inbound: 5 on hand + 3 landing yesterday = 8 d at 1 a day (≤ 14, > 7).
    await product('low', 'SUP-LOW'); await level(ids.low!, own, 5); await sales('SUP-LOW', 'EBAY', 1)
    const ib = randomUUID(); ids.inbound = ib
    await q(`INSERT INTO "InboundShipment" (id, "workspaceId", type, status, reference, "expectedAt", "updatedAt", "createdAt") VALUES ($1,$2,'SUPPLIER','IN_TRANSIT','PO-0418',$3,now(),$4)`,
      [ib, WS, new Date(today.getTime() - DAY), new Date(Date.now() - 2 * DAY)])
    await q(`INSERT INTO "InboundShipmentItem" (id, "workspaceId", "inboundShipmentId", "productId", sku, "quantityExpected") VALUES ($1,$2,$3,$4,'SUP-LOW',3)`, [randomUUID(), WS, ib, ids.low])
    // No sales, 3 units, low line 5 → LOW by units.
    await product('nosale', 'SUP-NOSALE', { lowStockThreshold: 5 }); await level(ids.nosale!, own, 3)
    // Another business: never seen.
    await product('other', 'SUP-OTHER', { ws: OTHER_WS })
    // Story rows for SUP-LOW: a stockout opened and closed, a movement, a sale (left out), an alert twice (two users).
    await q(`INSERT INTO "StockoutEvent" (id, "workspaceId", "productId", sku, "startedAt", "endedAt", "detectedBy", "velocityAtStart", "durationDays", "estimatedLostUnits") VALUES ($1,$2,$3,'SUP-LOW',$4,$5,'movement',1,2,2)`,
      [randomUUID(), WS, ids.low, new Date(Date.now() - 10 * DAY), new Date(Date.now() - 8 * DAY)])
    await q(`INSERT INTO "StockMovement" (id, "workspaceId", "productId", change, "balanceAfter", reason, "locationId", actor, "createdAt") VALUES ($1,$2,$3,5,5,'MANUAL_ADJUSTMENT',$4,'user-1',$5)`,
      [randomUUID(), WS, ids.low, own, new Date(Date.now() - 5 * DAY)])
    await q(`INSERT INTO "StockMovement" (id, "workspaceId", "productId", change, "balanceAfter", reason, "createdAt") VALUES ($1,$2,$3,-1,4,'ORDER_PLACED',$4)`,
      [randomUUID(), WS, ids.low, new Date(Date.now() - 4 * DAY)])
    const alertAt = new Date(Date.now() - 1 * DAY)
    for (const user of ['u1', 'u2']) {
      await q(`INSERT INTO "Notification" (id, "workspaceId", "userId", type, title, "entityType", "entityId", "createdAt") VALUES ($1,$2,$3,'SUPPLY','SUP-LOW is Low','Product',$4,$5)`,
        [randomUUID(), WS, user, ids.low, alertAt])
    }
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('every SKU of this business gets one level from the ladder; another business is never read', async () => {
    const read = await inBusiness(() => status.readSupplyStatuses())
    const by = new Map(read.statuses.map((s) => [s.sku, s]))
    expect([...by.keys()].sort()).toEqual(['SUP-FBA', 'SUP-LOW', 'SUP-NOSALE', 'SUP-OUT', 'SUP-OVER'])
    expect(read.warnings).toEqual([])

    expect(by.get('SUP-OUT')).toMatchObject({ level: 'OUT', rule: '0 sellable', where: { which: 'OWN', fba: null }, next: { words: 'Draft PO · 30', page: 'replenishment', href: '/fulfillment/replenishment?sku=SUP-OUT' } })
    expect(by.get('SUP-OVER')).toMatchObject({ level: 'OVER', where: { which: 'OWN' }, next: { page: 'stock' } })
    expect(by.get('SUP-NOSALE')).toMatchObject({ level: 'LOW', rule: 'no sales · 3 u ≤ low line 5 u', coverDays: { own: null, fba: null } })

    const low = by.get('SUP-LOW')!
    expect(low).toMatchObject({ level: 'LOW', rule: 'cover 8 d ≤ lead time 14 d', coverDays: { own: 8 } })
    expect(low.pipeline.inbound).toEqual({ units: 3, first: { shipmentId: ids.inbound, reference: 'PO-0418', eta: expect.any(String), late: true, lateDays: 1 } })
    expect(low.next).toEqual({ words: 'PO-0418 1 d late', page: 'inbound', href: `/fulfillment/inbound?shipment=${ids.inbound}`, waits: true, late: true })
  }, 60_000)

  it('the FBA lane: Amazon cover from the FBA send read, the send quantity in the pipeline, Outbound acts', async () => {
    const one = await inBusiness(() => status.getSupplyStatus(ids.fba!))
    const s = one.status
    expect(s.where.own).toMatchObject({ level: 'OK', units: 200, coverDays: 101 })
    expect(s.where.fba).toMatchObject({ level: 'CRITICAL', units: 3, coverDays: 1, leadTimeDays: 9, rule: 'cover 1 d ≤ ½ lead time 9 d' })
    expect(s).toMatchObject({ level: 'CRITICAL', where: { which: 'FBA' }, coverDays: { own: 101, fba: 1 }, ads: null })
    // need = ceil(2 × (9 + 7 + 35)) − 3 = 99; the warehouse has 200 free.
    expect(s.pipeline.fba).toEqual({ inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: 99, capReason: null })
    expect(s.next).toMatchObject({ words: 'Send 99 to Amazon', page: 'outbound', href: '/fulfillment/outbound/fba?sku=SUP-FBA' })
  }, 60_000)

  it('the list: filters, sort by level, counts per level for the ladder bar and per acting page', async () => {
    const all = await inBusiness(() => status.listSupplyStatuses({}))
    expect(all.total).toBe(5)
    expect(all.rows.map((r) => r.level)).toEqual(['OUT', 'CRITICAL', 'LOW', 'LOW', 'OVER'])
    expect(all.counts).toEqual({ OUT: 1, CRITICAL: 1, LOW: 2, OK: 0, OVER: 1 })
    expect(all.countsByPage).toEqual({ replenishment: 2, inbound: 1, stock: 0, outbound: 1 })

    const risk = await inBusiness(() => status.listSupplyStatuses({ level: 'out,critical', pageSize: '1', page: '2' }))
    expect(risk).toMatchObject({ total: 2, page: 2, pageSize: 1, counts: { OUT: 1, CRITICAL: 1, LOW: 2, OVER: 1 } })
    expect(risk.rows.map((r) => r.sku)).toEqual(['SUP-FBA'])

    expect((await inBusiness(() => status.listSupplyStatuses({ where: 'FBA' }))).rows.map((r) => r.sku)).toEqual(['SUP-FBA'])
    expect((await inBusiness(() => status.listSupplyStatuses({ q: 'over' }))).rows.map((r) => r.sku)).toEqual(['SUP-OVER'])
    expect((await inBusiness(() => status.listSupplyStatuses({ ids: `${ids.out},${ids.nosale}`, sort: 'sku' }))).rows.map((r) => r.sku)).toEqual(['SUP-NOSALE', 'SUP-OUT'])
    await expect(inBusiness(() => status.listSupplyStatuses({ level: 'HIGH' }))).rejects.toMatchObject({ code: 'BAD_QUERY', status: 400 })
  }, 60_000)

  it('one SKU: unknown → 404 NOT_FOUND; another business\'s product is unknown here', async () => {
    await expect(inBusiness(() => status.getSupplyStatus(randomUUID()))).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 })
    await expect(inBusiness(() => status.getSupplyStatus(ids.other!))).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 })
  }, 60_000)

  it('the story merges every source newest first, leaves sales out, one alert per minute; ahead holds the late ETA', async () => {
    const s = await inBusiness(() => story.getSupplyStory(ids.low!, { range: 30 }))
    expect(s.warnings).toEqual([])
    expect(s.events.map((e) => e.kind)).toEqual(['alert.SUPPLY', 'inbound.created', 'stock.manual_adjustment', 'stockout.closed', 'stockout.opened'])
    expect(s.events[1]).toMatchObject({ page: 'inbound', sentence: 'PO-0418 expected: 3 units', href: `/fulfillment/inbound?shipment=${ids.inbound}` })
    expect(s.events[2]).toMatchObject({ page: 'stock', who: 'user-1', sentence: 'Manual adjustment +5 at IT-MAIN · now 5', numbers: { change: 5, balanceAfter: 5 } })
    expect(s.events[3]).toMatchObject({ sentence: 'Back in stock after 2 d · about 2 units lost' })
    expect(s.countsByPage).toEqual({ replenishment: 0, inbound: 1, stock: 3, outbound: 0, alerts: 1 })
    expect(s.total).toBe(5)
    expect(s.nextCursor).toBeNull()
    expect(s.forecast).toBe('off')
    expect(s.ahead).toEqual([expect.objectContaining({ kind: 'inbound.eta', page: 'inbound', etaSource: 'INBOUND_DATE', sentence: 'PO-0418 lands: 3 units', numbers: { units: 3 } })])
  }, 60_000)

  it('the story pages by cursor and names a failing source while answering the rest', async () => {
    for (let i = 0; i < 55; i++) {
      await q(`INSERT INTO "StockMovement" (id, "workspaceId", "productId", change, "balanceAfter", reason, "createdAt") VALUES ($1,$2,$3,1,$4,'INVENTORY_COUNT',$5)`,
        [randomUUID(), WS, ids.over, 500 + i, new Date(Date.now() - (i + 1) * 3_600_000)])
    }
    const page1 = await inBusiness(() => story.getSupplyStory(ids.over!, { range: 30 }))
    expect(page1).toMatchObject({ total: 55, nextCursor: expect.any(String) })
    expect(page1.events).toHaveLength(50)
    const page2 = await inBusiness(() => story.getSupplyStory(ids.over!, { range: 30, cursor: page1.nextCursor }))
    expect(page2.events).toHaveLength(5)
    expect(page2.nextCursor).toBeNull()
    expect(new Set([...page1.events, ...page2.events].map((e) => e.id)).size).toBe(55)
    expect(page2.events[4]!.numbers).toEqual({ change: 1, balanceAfter: 554 })
    await expect(inBusiness(() => story.getSupplyStory(ids.over!, { cursor: 'nonsense' }))).rejects.toMatchObject({ code: 'BAD_QUERY' })

    const first = await inBusiness(() => story.getSupplyStory(ids.low!, { range: 90 }))
    const failing = story.STORY_SOURCES.map((src) => (src.name === 'alerts' ? { ...src, read: async () => { throw new Error('alerts answered 503') } } : src))
    const partial = await inBusiness(() => story.getSupplyStory(ids.low!, { range: 90 }, failing))
    expect(partial.warnings).toEqual([{ source: 'alerts', message: 'alerts answered 503' }])
    expect(partial.total).toBe(first.total - 1)
    await expect(inBusiness(() => story.getSupplyStory(ids.low!, { range: 7 }))).rejects.toMatchObject({ code: 'BAD_QUERY' })
    await expect(inBusiness(() => story.getSupplyStory(randomUUID()))).rejects.toMatchObject({ code: 'NOT_FOUND' })
  }, 60_000)
})
