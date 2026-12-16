/**
 * R-14 FBA send quantity — the reader on a fake client. The database client is a plain object handed in; the reused
 * reads (resolveAtp, openPlanUnits, the draft-lines reader, marked shipped, sealed cases, Amazon's restock rows) are
 * fakes through the `deps` door. The maths itself is @nexus/shared/fba-send-qty's (tested there). What this proves:
 * each number comes from the right source and is joined to the right SKU, the pool's markets scope the speed and the
 * drafts, the From's drafts come off W, settings come from BrandSettings or the defaults, and nothing is written.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))

import { FBA_SEND_DEFAULTS } from '@nexus/shared/fba-send-qty'
import { computeFbaSendQty, FbaSendQtyError, type FbaSendQtyDeps } from './fba-send-qty.service.js'
import type { SendDemandFacts } from '../fba-automation/send-demand.service.js'

const NOW = new Date('2026-12-10T10:00:00Z')
const DE = 'A1PA6795UKMFR9'
const IT = 'APJ6JRA9NG5V4'

type CronRunRow = { startedAt: Date; finishedAt: Date | null; status: string; outputSummary: string | null; errorMessage: string | null }
type Over = { cronRun?: CronRunRow | null; brand?: Record<string, unknown> | null; listings?: Array<{ productId: string; marketplace: string; fulfillmentMethod: string | null }>; fbaPools?: Array<{ id: string; code: string; servesMarketplaces: string[] }>; demandFacts?: SendDemandFacts }

function setup(over: Over = {}) {
  const writes: string[] = []
  const write = (name: string) => vi.fn(async () => { writes.push(name); throw new Error(`write ${name}`) })
  const products = [
    { id: 'p-vest', sku: 'AIREON-VEST-YEL-L', name: 'AIREON Hi-Vis Vest', totalStock: 0, fulfillmentMethod: 'FBA', fulfillmentChannel: null, images: [{ url: 'https://cdn.example/vest-front.jpg' }] },
    { id: 'p-helm', sku: 'XAVIA-HLM-WHT-S', name: 'XAVIA Carbon Helmet', totalStock: 0, fulfillmentMethod: 'FBA', fulfillmentChannel: null, images: [] },
  ]
  const groupBy = vi.fn(async () => [
    // vest: 5.4 a day on Amazon in the pool (IT + DE = 162 units / 30 d); 3 on eBay; 99 on Amazon UK (another pool).
    { sku: 'AIREON-VEST-YEL-L', channel: 'AMAZON', marketplace: 'IT', _sum: { unitsSold: 100 } },
    { sku: 'AIREON-VEST-YEL-L', channel: 'AMAZON', marketplace: 'DE', _sum: { unitsSold: 62 } },
    { sku: 'AIREON-VEST-YEL-L', channel: 'AMAZON', marketplace: 'UK', _sum: { unitsSold: 99 } },
    { sku: 'AIREON-VEST-YEL-L', channel: 'EBAY', marketplace: 'IT', _sum: { unitsSold: 30 } },
    { sku: 'XAVIA-HLM-WHT-S', channel: 'AMAZON', marketplace: 'IT', _sum: { unitsSold: 81 } },
  ])
  const db = {
    brandSettings: { findFirst: vi.fn(async () => (over.brand === undefined ? null : over.brand)), update: write('brandSettings') },
    stockLocation: {
      findFirst: vi.fn(async ({ where }: { where: { code: string } }) => (where.code === 'IT-MAIN' ? { id: 'loc-it', code: 'IT-MAIN' } : null)),
      findMany: vi.fn(async () => over.fbaPools ?? [{ id: 'loc-fba', code: 'AMAZON-EU-FBA', servesMarketplaces: ['IT', 'DE', 'FR', 'ES', 'NL'] }]),
    },
    product: { findMany: vi.fn(async () => products), update: write('product') },
    dailySalesAggregate: { groupBy },
    cronRun: { findFirst: vi.fn(async () => over.cronRun ?? null) },
    channelListing: { findMany: vi.fn(async () => over.listings ?? []) },
    stockLevel: {
      findMany: vi.fn(async () => [
        { id: 'lvl-vest', productId: 'p-vest', quantity: 75, reserved: 0 },
        { id: 'lvl-helm', productId: 'p-helm', quantity: 40, reserved: 0 },
      ]),
      update: write('stockLevel'),
    },
  }
  const atpRow = (productId: string, sku: string, fba: number, it: number, fbaInbound: number, fbaInboundStale: boolean) => ({
    productId, sku, fbaInbound, fbaInboundStale,
    byLocation: [
      { locationId: 'loc-fba', locationType: 'AMAZON_FBA', available: fba, quantity: fba, reserved: 0 },
      { locationId: 'loc-it', locationType: 'WAREHOUSE', available: it, quantity: it, reserved: 0 },
    ],
  })
  const deps = {
    resolveAtp: vi.fn(async () => new Map([
      ['p-vest', atpRow('p-vest', 'AIREON-VEST-YEL-L', 124, 75, 20, false)],
      ['p-helm', atpRow('p-helm', 'XAVIA-HLM-WHT-S', 101, 40, 0, true)],
    ])),
    openPlanUnits: vi.fn(async () => new Map([['p-vest', 0]])),
    openDraftLineUnits: vi.fn(async () => new Map([['p-vest', [
      { planId: 'd-it', sourceLocationId: 'loc-it', marketplaceId: IT, units: 12 },
      { planId: 'd-de-other-wh', sourceLocationId: 'loc-other', marketplaceId: DE, units: 5 },
      { planId: 'd-uk', sourceLocationId: 'loc-it', marketplaceId: 'A1F83G8C2ARO7P', units: 7 },
    ]]])),
    markedShippedUnits: vi.fn(async () => new Map([['p-vest', 24]])),
    sealedByLevel: vi.fn(async () => new Map([['lvl-vest', [{ unitsPerCase: 10, cases: 5 }]], ['lvl-helm', []]])),
    loadLatestRowsForCohort: vi.fn(async () => new Map([[`AIREON-VEST-YEL-L:${DE}`, { sku: 'AIREON-VEST-YEL-L', marketplace: DE, recommendedReplenishmentQty: 60, daysOfSupply: 20, asOf: new Date('2026-12-08T00:00:00Z') }]])),
    defaultStockLocation: vi.fn(async () => ({ id: 'loc-it', code: 'IT-MAIN' })),
    // FB-8: no forecast, no OOS days, no FBA/FBM split, no season → the basis is the flat average (AVG), as before.
    readFbaSkuFacts: vi.fn(async () => new Map(products.map((p) => [p.id, { fbaStock: 1, otherStock: 0, amazonOffers: new Set(), offers: new Set(), liveFbaListing: false, productMethod: 'FBA' }]))),
    readSendDemandFacts: vi.fn(async () => over.demandFacts ?? { forecast: new Map(), oosDays: new Map(), split: new Map(), season: new Map() }),
  }
  return { db, deps: deps as unknown as FbaSendQtyDeps, writes, groupBy, rawDeps: deps }
}

describe('computeFbaSendQty — the reader', () => {
  it('AIREON-VEST-YEL-L: pool numbers, in transit the bigger of Amazon and marked shipped, cover 27 d, R08 columns', async () => {
    const { db, deps, writes } = setup()
    const answer = await computeFbaSendQty({ from: 'IT-MAIN', market: 'de', now: NOW }, db as never, deps)
    expect(answer.from).toEqual({ id: 'loc-it', code: 'IT-MAIN' })
    expect(answer.market).toBe('DE')
    expect(answer.pool).toEqual({ locationId: 'loc-fba', code: 'AMAZON-EU-FBA', markets: ['IT', 'DE', 'FR', 'ES', 'NL'] })
    expect(answer.settingsSource).toBe('DEFAULTS')
    expect(answer.settings).toEqual(FBA_SEND_DEFAULTS)
    expect(answer.speedWindowDays).toBe(30)

    const vest = answer.rows.find((r) => r.sku === 'AIREON-VEST-YEL-L')!
    expect(vest.fbaAvailable).toBe(124)
    expect(vest.amazonInTransit).toBe(20)
    expect(vest.markedShipped).toBe(24)
    expect(vest.fbaInTransit).toBe(24) // max(20, 24), never 44
    expect(vest.speed).toBeCloseTo(5.4, 10) // (100 + 62) / 30; UK is another pool, eBay is not Amazon
    expect(vest.fbaCover).toBe(27)
    // Drafts to the pool's markets: 12 (IT) + 5 (DE, another warehouse); the UK draft is another pool.
    expect(vest.inDrafts).toBe(17)
    expect(vest.inOpenPlansOrDrafts).toBe(17)
    // Drafts FROM IT-MAIN, any market: 12 + 7. Keep-back: eBay 1 a day × 14 = 14. W = 75 − 19 − 14 = 42.
    expect(vest.inOpenDraftsFromHere).toBe(19)
    expect(vest.ownChannelsPerDay).toBeCloseTo(1, 10)
    expect(vest.keepBack).toBe(14)
    expect(vest.warehouseFree).toBe(42)
    expect(vest.need).toBe(276 - 124 - 24 - 17)
    expect(vest.ours).toEqual({ cases: [{ unitsPerCase: 10, cases: 4 }], looseUnits: 2, units: 42 })
    expect(vest.sendQty).toBe(42)
    expect(vest.limitedBy).toBe('WAREHOUSE')
    expect(vest.amazonSays).toEqual({ qty: 60, market: 'DE', daysOfSupply: 20, asOf: '2026-12-08T00:00:00.000Z' })
    expect(vest.fromAvailable).toBe(75)
    expect(vest.fromFreeSealed).toEqual([{ unitsPerCase: 10, cases: 5 }])
    expect(writes).toEqual([])
  })

  it('stale Amazon inbound skips the SKU with a reason; no restock row → Amazon says null', async () => {
    const { db, deps } = setup()
    const answer = await computeFbaSendQty({ from: 'IT-MAIN', market: 'DE', now: NOW }, db as never, deps)
    const helm = answer.rows.find((r) => r.sku === 'XAVIA-HLM-WHT-S')!
    expect(helm.fbaCover).toBe(37) // 101 / 2.7
    expect(helm.skip?.code).toBe('INBOUND_STALE')
    expect(helm.ours).toBeNull()
    expect(helm.sendQty).toBeNull()
    expect(helm.amazonSays).toBeNull()
  })

  it('reads the speed window from the suggestions (30 d before now) and asks Amazon says for the picked market only', async () => {
    const { db, deps, groupBy, rawDeps } = setup()
    await computeFbaSendQty({ from: 'IT-MAIN', market: 'DE', now: NOW }, db as never, deps)
    const where = (groupBy.mock.calls[0] as unknown as [{ where: { day: { gte: Date } } }])[0].where
    expect(where.day.gte.toISOString()).toBe('2026-11-10T10:00:00.000Z')
    expect(rawDeps.loadLatestRowsForCohort).toHaveBeenCalledWith({ skus: ['AIREON-VEST-YEL-L', 'XAVIA-HLM-WHT-S'], marketplaceIds: [DE] })
  })

  it('a product listed FBA and FBM on Amazon in the pool is flagged; an FBM listing in another pool is not', async () => {
    const { db, deps } = setup({
      listings: [
        { productId: 'p-vest', marketplace: 'IT', fulfillmentMethod: 'FBA' },
        { productId: 'p-vest', marketplace: 'DE', fulfillmentMethod: 'FBM' },
        { productId: 'p-helm', marketplace: 'IT', fulfillmentMethod: null },
        { productId: 'p-helm', marketplace: 'UK', fulfillmentMethod: 'FBM' },
      ],
    })
    const answer = await computeFbaSendQty({ from: 'IT-MAIN', now: NOW }, db as never, deps)
    expect(answer.rows.find((r) => r.productId === 'p-vest')!.flags.map((f) => f.code)).toEqual(['SOLD_FBA_AND_FBM'])
    expect(answer.rows.find((r) => r.productId === 'p-helm')!.flags).toEqual([])
  })

  it('settings come from BrandSettings (case only) and change the send quantity', async () => {
    const { db, deps } = setup({ brand: { fbaDaysToAmazon: 9, fbaSafetyDays: 7, fbaTargetCoverDays: 35, fbaKeepBackDays: 0, fbaRounding: 'UP', fbaPackMode: 'CASE_ONLY' } })
    const answer = await computeFbaSendQty({ from: 'IT-MAIN', market: 'IT', now: NOW }, db as never, deps)
    expect(answer.settingsSource).toBe('BUSINESS')
    const vest = answer.rows.find((r) => r.productId === 'p-vest')!
    expect(vest.warehouseFree).toBe(75 - 19)
    expect(vest.ours).toEqual({ cases: [{ unitsPerCase: 10, cases: 5 }], looseUnits: 0, units: 50 })
    expect(vest.limitedBy).toBe('WAREHOUSE')
  })

  it('default From when none is named; refusals in words', async () => {
    const { db, deps, rawDeps } = setup()
    const answer = await computeFbaSendQty({ now: NOW }, db as never, deps)
    expect(answer.from.code).toBe('IT-MAIN')
    expect(answer.market).toBe('IT')
    expect(rawDeps.defaultStockLocation).toHaveBeenCalled()

    await expect(computeFbaSendQty({ from: 'NOPE', now: NOW }, db as never, deps)).rejects.toMatchObject({ code: 'UNKNOWN_FROM', status: 404 })
    await expect(computeFbaSendQty({ market: 'Germany', now: NOW }, db as never, deps)).rejects.toBeInstanceOf(FbaSendQtyError)
    const none = setup({ fbaPools: [] })
    await expect(computeFbaSendQty({ from: 'IT-MAIN', now: NOW }, none.db as never, none.deps)).rejects.toMatchObject({ code: 'NO_FBA_POOL' })
  })

  it('thumbnailUrl: the first image (lowest sortOrder) when there is one, else null', async () => {
    const { db, deps } = setup()
    const answer = await computeFbaSendQty({ from: 'IT-MAIN', now: NOW }, db as never, deps)
    expect(answer.rows.find((r) => r.productId === 'p-vest')!.thumbnailUrl).toBe('https://cdn.example/vest-front.jpg')
    expect(answer.rows.find((r) => r.productId === 'p-helm')!.thumbnailUrl).toBeNull()
    const select = (db.product.findMany.mock.calls[0] as unknown as [{ select: { images: unknown } }])[0].select
    expect(select.images).toEqual({ select: { url: true }, orderBy: { sortOrder: 'asc' }, take: 1 })
  })
})

describe('computeFbaSendQty — fbaSync, the latest Amazon FBA stock read', () => {
  const STARTED = new Date('2026-12-10T08:00:00Z')
  const FINISHED = new Date('2026-12-10T08:01:30Z')
  const run = (over: Partial<CronRunRow>): CronRunRow => ({ startedAt: STARTED, finishedAt: FINISHED, status: 'SUCCESS', outputSummary: null, errorMessage: null, ...over })

  it('a SUCCESS run whose summary counts errors=1 (a failed fetch) is failed', async () => {
    const { db, deps } = setup({ cronRun: run({ outputSummary: 'marketplace=APJ6JRA9NG5V4 fetched=0 updated=0 errors=1 unmatched=0' }) })
    const answer = await computeFbaSendQty({ from: 'IT-MAIN', now: NOW }, db as never, deps)
    expect(answer.fbaSync).toEqual({
      lastRunAt: '2026-12-10T08:00:00.000Z', finishedAt: '2026-12-10T08:01:30.000Z', status: 'SUCCESS',
      failed: true, errorCount: 1, fetched: 0, notWritten: 0, unknownErrors: 0, notRead: {}, errorMessage: null,
    })
    expect(answer.generatedAt).toBe(NOW.toISOString())
    const args = (db.cronRun.findFirst.mock.calls[0] as unknown as [{ where: unknown; orderBy: unknown }])[0]
    expect(args.where).toEqual({ jobName: 'amazon-inventory-sync', status: { not: 'RUNNING' } })
    expect(args.orderBy).toEqual({ startedAt: 'desc' })
  })

  it.each([
    ['the live case: 18 of 176 rows not written', 'fetched=176 updated=0 errors=18 unmatched=2', { failed: false, errorCount: 18, notWritten: 18, unknownErrors: 18, notRead: {} }],
    ['the products are named', 'fetched=176 updated=0 errors=3 unmatched=2 unknown=0 notRead=TWO_SKUS:p1;PART:p2', { failed: false, notWritten: 3, unknownErrors: 0, notRead: { p1: 'TWO_SKUS', p2: 'PART' } }],
    ['every row failed', 'fetched=3 updated=0 errors=3 unmatched=0', { failed: true, notWritten: 0 }],
    ['the FBA location is missing: nothing was written', 'fetched=176 updated=0 errors=1 unmatched=0 config=missing', { failed: true, notWritten: 0 }],
  ])('%s', async (_name, words, expected) => {
    const { db, deps } = setup({ cronRun: run({ outputSummary: `marketplace=APJ6JRA9NG5V4 ${words}` }) })
    expect((await computeFbaSendQty({ from: 'IT-MAIN', now: NOW }, db as never, deps)).fbaSync).toMatchObject(expected)
  })

  it('a failed read keeps the names of the last good one', async () => {
    const { db, deps } = setup({ cronRun: run({ status: 'FAILED', errorMessage: 'SP-API 403' }) })
    db.cronRun.findFirst.mockImplementation((async (a: { where: { status: unknown } }) => (a.where.status === 'SUCCESS' ? run({ outputSummary: 'marketplace=M fetched=9 updated=0 errors=1 unmatched=0 unknown=0 notRead=PART:p2' }) : run({ status: 'FAILED' }))) as never)
    expect((await computeFbaSendQty({ from: 'IT-MAIN', now: NOW }, db as never, deps)).fbaSync).toMatchObject({ failed: true, notRead: { p2: 'PART' } })
  })

  it('a FAILED run is failed and carries its error message', async () => {
    const { db, deps } = setup({ cronRun: run({ status: 'FAILED', errorMessage: 'SP-API 403' }) })
    const answer = await computeFbaSendQty({ from: 'IT-MAIN', now: NOW }, db as never, deps)
    expect(answer.fbaSync).toMatchObject({ status: 'FAILED', failed: true, errorCount: null, fetched: null, errorMessage: 'SP-API 403' })
  })

  it('SUCCESS with errors=0 and fetched=0 is not failed', async () => {
    const { db, deps } = setup({ cronRun: run({ outputSummary: 'marketplace=APJ6JRA9NG5V4 fetched=0 updated=0 errors=0 unmatched=0' }) })
    const answer = await computeFbaSendQty({ from: 'IT-MAIN', now: NOW }, db as never, deps)
    expect(answer.fbaSync).toMatchObject({ status: 'SUCCESS', failed: false, errorCount: 0, fetched: 0 })
  })

  it('no run: every field null, failed false', async () => {
    const { db, deps } = setup()
    const answer = await computeFbaSendQty({ from: 'IT-MAIN', now: NOW }, db as never, deps)
    expect(answer.fbaSync).toEqual({ lastRunAt: null, finishedAt: null, status: null, failed: false, errorCount: null, fetched: null, notWritten: 0, unknownErrors: 0, notRead: {}, errorMessage: null })
  })

  it('a named product is skipped alone; the others keep their send', async () => {
    const plain = setup()
    const before = (await computeFbaSendQty({ from: 'IT-MAIN', market: 'DE', now: NOW }, plain.db as never, plain.deps)).rows
    const vest = before.find((r) => r.sku === 'AIREON-VEST-YEL-L')!
    const { db, deps } = setup({ cronRun: run({ outputSummary: `marketplace=M fetched=176 updated=3 errors=2 unmatched=0 unknown=0 notRead=TWO_SKUS:${vest.productId}` }) })
    const rows = (await computeFbaSendQty({ from: 'IT-MAIN', market: 'DE', now: NOW }, db as never, deps)).rows
    expect(rows.find((r) => r.productId === vest.productId)).toMatchObject({ sendQty: null, ours: null, skip: { code: 'AMAZON_NOT_READ', words: 'Amazon number not read: two seller SKUs' } })
    expect(rows.filter((r) => r.productId !== vest.productId)).toEqual(before.filter((r) => r.productId !== vest.productId))
  })

  it('FB-8: every row carries a basis; with no forecast it is the flat average and the numbers do not move', async () => {
    const { db, deps, rawDeps } = setup()
    const answer = await computeFbaSendQty({ from: 'IT-MAIN', market: 'DE', now: NOW }, db as never, deps)
    const vest = answer.rows.find((r) => r.sku === 'AIREON-VEST-YEL-L')!
    expect(vest.basis).toMatchObject({ method: 'AVG', forecastState: 'NONE', forecastAt: null, windowDays: 30, oosDaysCorrected: 0, fbaShare: 1, coverTargetDays: 51 })
    expect(vest.basis.dailyDemand).toBeCloseTo(5.4, 6)
    expect(vest.basis.words).toBe('5.4 a day on Amazon over the last 30 d · for 51 d (no forecast yet)')
    expect(vest.steps[0]).toBe(`Speed = 5.40 a day: ${vest.basis.words}`)
    // One batched read for every SKU, scoped to the pool and the speed window.
    expect(rawDeps.readSendDemandFacts).toHaveBeenCalledTimes(1)
    const [scope] = rawDeps.readSendDemandFacts.mock.calls[0] as unknown as [{ products: unknown[]; poolLocationId: string; poolMarkets: string[]; windowDays: number; coverTargetDays: number; since: Date }]
    expect(scope.products).toHaveLength(2)
    expect(scope).toMatchObject({ poolLocationId: 'loc-fba', poolMarkets: ['IT', 'DE', 'FR', 'ES', 'NL'], windowDays: 30, coverTargetDays: 51 })
    expect(scope.since.toISOString()).toBe('2026-11-10T10:00:00.000Z')
  })

  it('FB-8: a fresh forecast, OOS days and the FBA share size the send; the basis says so', async () => {
    const at = new Date('2026-12-10T02:00:00Z')
    const { db, deps } = setup({
      demandFacts: {
        // vest: fresh forecast for IT and DE (the two selling markets): 153 units over 51 d = 3 a day.
        forecast: new Map([['AIREON-VEST-YEL-L', new Map([['IT', { units: 102, daysCovered: 51, generatedAt: at }], ['DE', { units: 51, daysCovered: 51, generatedAt: at }]])]]),
        oosDays: new Map([['p-helm', 3]]),
        // IT: 50 of its 100 Amazon units were FBM order lines → IT 2 a day × 0.5 + DE 1 a day × 1 = 2 a day FBA.
        split: new Map([['AIREON-VEST-YEL-L', new Map([['IT', { fba: 0, fbm: 50 }]])]]),
        season: new Map(),
      },
    })
    const answer = await computeFbaSendQty({ from: 'IT-MAIN', market: 'IT', now: NOW }, db as never, deps)
    const vest = answer.rows.find((r) => r.sku === 'AIREON-VEST-YEL-L')!
    expect(vest.basis).toMatchObject({ method: 'FORECAST', forecastState: 'FRESH', forecastAt: at.toISOString(), dailyDemand: 3, fbaDailyDemand: 2, fbaShareFrom: 'ORDERS' })
    expect(vest.speed).toBe(2)
    expect(vest.fbaCover).toBe(Math.floor((124 + 24) / 2))
    expect(vest.need).toBe(Math.max(0, 2 * 51 - 124 - 24 - 17))
    // helm: 81 units, 3 OOS days → 81 / 27 = 3 a day (was 2.7).
    const helm = answer.rows.find((r) => r.sku === 'XAVIA-HLM-WHT-S')!
    expect(helm.basis).toMatchObject({ method: 'AVG', oosDaysCorrected: 3, dailyDemand: 3 })
    expect(helm.fbaCover).toBe(Math.floor(101 / 3))
  })
})
