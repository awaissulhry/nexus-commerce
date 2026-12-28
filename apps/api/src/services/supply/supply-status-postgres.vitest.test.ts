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
    await q(`INSERT INTO "StockMovement" (id, "workspaceId", "productId", change, "balanceAfter", reason, "locationId", "createdAt") VALUES ($1,$2,$3,-1,4,'ORDER_PLACED',$4,$5)`,
      [randomUUID(), WS, ids.low, own, new Date(Date.now() - 4 * DAY)])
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

    expect(by.get('SUP-OUT')).toMatchObject({ level: 'OUT', rule: '0 sellable', where: { which: 'OWN', fba: null }, next: { words: 'Set supplier to order 30', page: 'replenishment', href: '/fulfillment/replenishment?sku=SUP-OUT' } })
    expect(by.get('SUP-OVER')).toMatchObject({ level: 'OVER', where: { which: 'OWN' }, next: { page: 'stock' } })
    expect(by.get('SUP-NOSALE')).toMatchObject({ level: 'LOW', rule: 'no sales · 3 u ≤ low line 5 u', coverDays: { own: null, fba: null } })

    const low = by.get('SUP-LOW')!
    expect(low).toMatchObject({ level: 'LOW', rule: 'cover 8 d ≤ lead time 14 d', coverDays: { own: 8 } })
    expect(low.pipeline.inbound).toEqual({ units: 3, first: { shipmentId: ids.inbound, reference: 'PO-0418', eta: expect.any(String), late: true, lateDays: 1 } })
    // The 3 late units are already in the 8 d and leave 30 to order: they do not hide it (the late inbound stays in the pipeline).
    expect(low.next).toEqual({ words: 'Set supplier to order 30', page: 'replenishment', href: '/fulfillment/replenishment?sku=SUP-LOW', waits: false, late: false })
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
    // FB-3e: the lane names the pool it judges, also when no other pool holds stock.
    expect(s.where.fba?.pool).toEqual({ code: 'AMAZON-EU-FBA', market: 'IT' })
    expect(s.where.fba?.otherPools).toEqual([])
  }, 60_000)

  it('the list: filters, sort by level, counts per level for the ladder bar and per acting page', async () => {
    const all = await inBusiness(() => status.listSupplyStatuses({}))
    expect(all.total).toBe(5)
    expect(all.rows.map((r) => r.level)).toEqual(['OUT', 'CRITICAL', 'LOW', 'LOW', 'OVER'])
    expect(all.counts).toEqual({ OUT: 1, CRITICAL: 1, LOW: 2, OK: 0, OVER: 1 })
    expect(all.countsByPage).toEqual({ replenishment: 3, inbound: 0, stock: 0, outbound: 1 })
    // FB-3c (X17): the one Out row sits in exactly one page's at-risk count.
    expect(Object.values(all.outByPage).reduce((a, b) => a + b, 0)).toBe(1)
    for (const [page, n] of Object.entries(all.outByPage)) expect(n).toBeLessThanOrEqual(all.countsByPage[page as keyof typeof all.countsByPage])
    // countsByWhere: the at-risk rows per Where from this one read = what a where=X read counts (the desk's chips).
    expect(Object.values(all.countsByWhere).reduce((a, b) => a + b, 0)).toBe(4)
    for (const which of ['OWN', 'FBA', 'BOTH'] as const) {
      const lane = await inBusiness(() => status.listSupplyStatuses({ where: which }))
      expect(all.countsByWhere[which]).toBe(lane.counts.OUT + lane.counts.CRITICAL + lane.counts.LOW)
      expect(lane.countsByWhere).toEqual(all.countsByWhere)
    }

    const risk = await inBusiness(() => status.listSupplyStatuses({ level: 'out,critical', pageSize: '1', page: '2' }))
    expect(risk).toMatchObject({ total: 2, page: 2, pageSize: 1, counts: { OUT: 1, CRITICAL: 1, LOW: 2, OVER: 1 } })
    expect(risk.rows.map((r) => r.sku)).toEqual(['SUP-FBA'])

    expect((await inBusiness(() => status.listSupplyStatuses({ where: 'FBA' }))).rows.map((r) => r.sku)).toEqual(['SUP-FBA'])
    expect((await inBusiness(() => status.listSupplyStatuses({ q: 'over' }))).rows.map((r) => r.sku)).toEqual(['SUP-OVER'])
    expect((await inBusiness(() => status.listSupplyStatuses({ ids: `${ids.out},${ids.nosale}`, sort: 'sku' }))).rows.map((r) => r.sku)).toEqual(['SUP-NOSALE', 'SUP-OUT'])
    await expect(inBusiness(() => status.listSupplyStatuses({ level: 'HIGH' }))).rejects.toMatchObject({ code: 'BAD_QUERY', status: 400 })
  }, 60_000)

  it('the page that acts and the brand filter the whole list, not one page of it, and the numbers beside them stay true', async () => {
    const parent = randomUUID()
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "isParent", brand, "updatedAt") VALUES ($1,$2,'SUP-BRAND-FAM','Family',10,true,'Gale, Sons',now())`, [parent, WS])
    await q(`UPDATE "Product" SET "parentId" = $1 WHERE id = $2`, [parent, ids.out])
    await q(`UPDATE "Product" SET brand = 'Norte' WHERE id = ANY($1)`, [[ids.fba, ids.over]])
    await q(`UPDATE "Product" SET brand = 'Elsewhere' WHERE id = $1`, [ids.other])
    try {
      const list = async (query: Parameters<typeof status.listSupplyStatuses>[0]) => {
        const answer = await inBusiness(() => status.listSupplyStatuses({ ...query, idsOnly: null }))
        return answer as unknown as import('./supply-status.service.js').SupplyListAnswer
      }
      const all = await list({ brands: '1' })
      // SKUs at risk only (SUP-OVER is not), a size takes the brand of its product, no brand last, never another business's brand.
      expect(all.brands).toEqual([{ name: 'Gale, Sons', count: 1 }, { name: 'Norte', count: 1 }, { name: '', count: 2 }])
      expect(await list({})).not.toHaveProperty('brands')

      const acts = await list({ actsIn: 'outbound', pageSize: '1' })
      expect([acts.rows.map((r) => r.sku), acts.total, acts.counts.CRITICAL, acts.counts.OUT]).toEqual([['SUP-FBA'], 1, 1, 0])
      expect(acts.countsByPage, 'the cards keep the count of every page').toEqual(all.countsByPage)
      expect(acts.countsByWhere).toEqual({ OWN: 0, FBA: 1, BOTH: 0 })
      const pages = await list({ actsIn: 'replenishment,inbound' })
      expect(pages.total).toBe(all.countsByPage.replenishment + all.countsByPage.inbound)

      expect((await list({ brand: 'Gale, Sons' })).rows.map((r) => r.sku), 'a comma is part of the name').toEqual(['SUP-OUT'])
      expect((await list({ brand: ['Norte', 'Gale, Sons'], level: 'OUT,CRITICAL,LOW' })).rows.map((r) => r.sku)).toEqual(['SUP-OUT', 'SUP-FBA'])
      expect((await list({ brand: '', level: 'OUT,CRITICAL,LOW', sort: 'sku' })).rows.map((r) => r.sku)).toEqual(['SUP-LOW', 'SUP-NOSALE'])
      const gale = await list({ brand: 'Gale, Sons', brands: '1' })
      expect([gale.countsByPage.outbound, gale.countsByWhere.FBA, gale.brands?.length]).toEqual([0, 0, 3])
      expect((await list({ brand: 'Norte', actsIn: 'replenishment' })).total).toBe(0)
      await expect(list({ actsIn: 'mars' })).rejects.toMatchObject({ code: 'BAD_QUERY', status: 400 })
    } finally {
      await q(`UPDATE "Product" SET "parentId" = NULL WHERE id = $1`, [ids.out])
      await q(`UPDATE "Product" SET brand = NULL WHERE id = ANY($1)`, [[ids.fba, ids.over, ids.other]])
      await q(`DELETE FROM "Product" WHERE id = $1`, [parent])
    }
  }, 60_000)

  it('FB-3b: idsOnly answers the matching ids in the sort order, the counts, no row bodies', async () => {
    const risk = await inBusiness(() => status.listSupplyStatuses({ idsOnly: '1', level: 'OUT,CRITICAL' }))
    expect(risk).toEqual({
      ids: [ids.out, ids.fba], total: 2, capped: false, counts: { OUT: 1, CRITICAL: 1, LOW: 2, OK: 0, OVER: 1 },
      warnings: [], generatedAt: expect.any(String),
    })
    expect(risk).not.toHaveProperty('rows')
    expect((await inBusiness(() => status.listSupplyStatuses({ idsOnly: '1', where: 'FBA' }))).ids).toEqual([ids.fba])
    expect((await inBusiness(() => status.listSupplyStatuses({ idsOnly: '1', q: 'sup-low' }))).ids).toEqual([ids.low])
    expect((await inBusiness(() => status.listSupplyStatuses({ idsOnly: '0', pageSize: '1' }))).rows).toHaveLength(1)
  }, 60_000)

  it('FB-3b: idsOnly stops at 5,000 ids and says capped (one computation, no second read)', async () => {
    const many = Array.from({ length: status.SUPPLY_IDS_ONLY_MAX + 3 }, (_, i) => ({
      productId: `cap-${String(i).padStart(5, '0')}`, sku: `CAP-${String(i).padStart(5, '0')}`, name: null, parentId: null,
      velocity: 1, daysOfStockLeft: 0, leadTimeDays: 14, effectiveStock: 0, reorderPoint: 14, reorderQuantity: 30, needsReorder: true,
      byLocation: [], openShipments: [], openPurchaseOrders: [], totalOnOrder: 0, draftOnOrder: 0, fulfillmentMethod: 'FBM', fbaStock: 0, fbaInbound: 0,
    }))
    const computeReplenishmentSuggestions = vi.fn(async () => ({ suggestions: many, pooledHere: null }))
    const computeFbaSendQty = vi.fn()
    const answer = await status.listSupplyStatuses({ idsOnly: '1' }, {}, { computeReplenishmentSuggestions, computeFbaSendQty } as never)
    expect(answer).toMatchObject({ total: status.SUPPLY_IDS_ONLY_MAX + 3, capped: true, counts: { OUT: status.SUPPLY_IDS_ONLY_MAX + 3 } })
    expect(answer.ids).toHaveLength(status.SUPPLY_IDS_ONLY_MAX)
    expect(answer.ids[0]).toBe('cap-00000')
    expect(computeReplenishmentSuggestions).toHaveBeenCalledTimes(1)
    expect(computeFbaSendQty).not.toHaveBeenCalled()
  }, 60_000)

  it('FB-3b: parentIds answers each family by its worst size, from the same read; rows are the sizes', async () => {
    const parent = await product('fam', 'SUP-FAM')
    await q(`UPDATE "Product" SET "isParent" = true WHERE id = $1`, [parent])
    const empty = await product('famEmpty', 'SUP-FAM-EMPTY')
    await q(`UPDATE "Product" SET "isParent" = true WHERE id = $1`, [empty])
    const size = async (key: string, sku: string, units: number) => {
      const id = await product(key, sku)
      await q(`UPDATE "Product" SET "parentId" = $2 WHERE id = $1`, [id, parent])
      await level(id, own, units)
      await sales(sku, 'EBAY', 1)
    }
    await size('famS', 'SUP-FAM-S', 0)
    await size('famM', 'SUP-FAM-M', 5)
    await size('famL', 'SUP-FAM-L', 0)
    for (const [productId, url] of [[parent, 'https://img.test/fam.jpg'], [ids.famM, 'https://img.test/m.jpg']]) {
      await q(`INSERT INTO "ProductImage" (id, "workspaceId", "productId", url, type, "updatedAt") VALUES ($1,$2,$3,$4,'MAIN',now())`, [randomUUID(), WS, productId, url])
    }
    const otherParent = await product('otherParent', 'SUP-OTHER-FAM', { ws: OTHER_WS })

    const answer = await inBusiness(() => status.listSupplyStatuses({ parentIds: `${parent},${empty},${otherParent}`, sort: 'sku' }))
    expect(answer.rows.map((r) => r.sku)).toEqual(['SUP-FAM-L', 'SUP-FAM-M', 'SUP-FAM-S'])
    // Table rules R5: a row carries its own photo and its family (the table falls back to the family's photo itself).
    expect(answer.rows.find((r) => r.sku === 'SUP-FAM-M')).toMatchObject({
      thumbnailUrl: 'https://img.test/m.jpg', parent: { id: parent, sku: 'SUP-FAM', name: 'Product SUP-FAM', thumbnailUrl: 'https://img.test/fam.jpg' },
    })
    expect(answer.rows.find((r) => r.sku === 'SUP-FAM-S')).toMatchObject({ thumbnailUrl: null, parent: { id: parent, thumbnailUrl: 'https://img.test/fam.jpg' } })
    expect((await inBusiness(() => status.listSupplyStatuses({ ids: ids.over! }))).rows[0]).toMatchObject({ thumbnailUrl: null, parent: null })
    expect(answer.counts).toEqual({ OUT: 2, CRITICAL: 1, LOW: 0, OK: 0, OVER: 0 })
    expect(answer.families).toEqual([
      {
        parentId: parent, level: 'OUT', sizes: 3, counts: { OUT: 2, CRITICAL: 1, LOW: 0, OK: 0, OVER: 0 },
        worst: { productId: ids.famL, sku: 'SUP-FAM-L', level: 'OUT', coverDays: { own: 0, fba: null }, next: expect.objectContaining({ page: 'replenishment' }) },
      },
      { parentId: empty, level: null, worst: null, sizes: 0, counts: { OUT: 0, CRITICAL: 0, LOW: 0, OK: 0, OVER: 0 } },
      { parentId: otherParent, level: null, worst: null, sizes: 0, counts: { OUT: 0, CRITICAL: 0, LOW: 0, OK: 0, OVER: 0 } },
    ])

    // With ids too: the rows are those ids and the sizes; the family is judged by ALL its sizes whatever the filters.
    const mixed = await inBusiness(() => status.listSupplyStatuses({ ids: ids.over!, parentIds: parent, level: 'OVER' }))
    expect(mixed.rows.map((r) => r.sku)).toEqual(['SUP-OVER'])
    expect(mixed.families?.[0]).toMatchObject({ level: 'OUT', sizes: 3 })
    // idsOnly + parentIds: the ids and the families together.
    const both = await inBusiness(() => status.listSupplyStatuses({ idsOnly: '1', parentIds: parent, level: 'CRITICAL' }))
    expect(both.ids).toEqual([ids.famM])
    expect(both.families?.[0]?.worst?.sku).toBe('SUP-FAM-L')
  }, 60_000)

  it('FB-3e: the other Amazon pools are facts beside the judged pool; the level, rule and next step stay', async () => {
    const before = (await inBusiness(() => status.getSupplyStatus(ids.fba!))).status
    const pool = async (code: string, market: string, active = true) => {
      const id = randomUUID()
      await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "servesMarketplaces", "isActive", "updatedAt") VALUES ($1,$2,'AMAZON_FBA',$3,$3,ARRAY[$4],$5,now())`, [id, WS, code, market, active])
      return id
    }
    await level(ids.fba!, await pool('AMAZON-DE-FBA', 'DE'), 40)
    await level(ids.fba!, await pool('AMAZON-FR-FBA', 'FR'), 12)
    await level(ids.fba!, await pool('AMAZON-ES-FBA', 'ES'), 0) // nothing there: left out
    await level(ids.fba!, await pool('AMAZON-PL-FBA', 'PL', false), 9) // inactive pool: left out

    const after = (await inBusiness(() => status.getSupplyStatus(ids.fba!))).status
    expect(after.where.fba?.pool).toEqual({ code: 'AMAZON-EU-FBA', market: 'IT' })
    expect(after.where.fba?.otherPools).toEqual([
      { code: 'AMAZON-DE-FBA', market: 'DE', units: 40 },
      { code: 'AMAZON-FR-FBA', market: 'FR', units: 12 },
    ])
    expect(after.where.fba).toMatchObject({ level: before.where.fba!.level, units: 3, rule: before.where.fba!.rule })
    expect({ level: after.level, rule: after.rule, next: after.next }).toEqual({ level: before.level, rule: before.rule, next: before.next })

    // The list read carries the same facts (one batched read for every row).
    const listed = await inBusiness(() => status.listSupplyStatuses({ ids: ids.fba! }))
    expect(listed.rows[0]?.where.fba?.otherPools?.map((p) => p.units)).toEqual([40, 12])
    expect(listed.warnings).toEqual([])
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

    // A person is shown by name, stored as an id or as a login; with no display name the stored value stays.
    await q(`INSERT INTO "UserProfile" (id, email, "displayName", status, "updatedAt") VALUES ('user-1','marta@example.test','Marta B.','active',now())`)
    const who = async () => (await inBusiness(() => story.getSupplyStory(ids.low!, { range: 30 }))).events[2]!.who
    expect(await who()).toBe('Marta B.')
    await q(`UPDATE "UserProfile" SET id = 'user-9' WHERE id = 'user-1'`)
    expect(await who()).toBe('user-1')
  }, 60_000)

  it('the story pages by cursor and names a failing source while answering the rest', async () => {
    for (let i = 0; i < 55; i++) {
      await q(`INSERT INTO "StockMovement" (id, "workspaceId", "productId", change, "balanceAfter", reason, "locationId", "createdAt") VALUES ($1,$2,$3,1,$4,'INVENTORY_COUNT',$5,$6)`,
        [randomUUID(), WS, ids.over, 500 + i, own, new Date(Date.now() - (i + 1) * 3_600_000)])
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

  it('R: a dismissed order suggestion keeps the level Out, waits for no decision on any page, and comes back with restore', async () => {
    const { recomputeStoredRecommendations } = await import('../replenishment/suggestions.service.js')
    const recs = await import('../replenishment-recommendation.service.js')
    const { readReplenishmentFlow } = await import('../replenishment/flow-counts.service.js')
    await inBusiness(() => recomputeStoredRecommendations())
    const [before, flowBefore] = [await inBusiness(() => status.listSupplyStatuses({})), await inBusiness(() => readReplenishmentFlow())]
    const open = (await inBusiness(() => recs.getActiveRecommendations([ids.out!]))).get(ids.out!)!
    await inBusiness(() => recs.dismissRecommendation({ recommendationId: open.id }))

    const held = await inBusiness(() => status.listSupplyStatuses({}))
    expect(held.warnings).toEqual([])
    expect(held.counts).toEqual(before.counts)
    expect(held.rows.find((r) => r.sku === 'SUP-OUT')).toMatchObject({ level: 'OUT', next: { page: 'replenishment', waits: true, words: expect.stringContaining('Order dismissed until') } })
    expect(held.countsByPage.replenishment).toBe(before.countsByPage.replenishment - 1)
    expect(held.outByPage.replenishment).toBe(before.outByPage.replenishment - 1)
    // The nightly run stores no new suggestion for it, and the strip moves it from To decide to Dismissed.
    await inBusiness(() => recomputeStoredRecommendations())
    const flowHeld = await inBusiness(() => readReplenishmentFlow())
    expect(flowHeld.toDecide.count).toBe(flowBefore.toDecide.count - 1)
    expect(flowHeld.dismissed14d.count).toBe(flowBefore.dismissed14d.count + 1)

    expect(await inBusiness(() => recs.restoreRecommendations([open.id]))).toEqual({ restored: 1, alreadyOpen: 0, failed: [] })
    expect((await inBusiness(() => status.listSupplyStatuses({}))).countsByPage).toEqual(before.countsByPage)
    const flowBack = await inBusiness(() => readReplenishmentFlow())
    expect([flowBack.toDecide.count, flowBack.dismissed14d.count]).toEqual([flowBefore.toDecide.count, flowBefore.dismissed14d.count])
  }, 120_000)
})
