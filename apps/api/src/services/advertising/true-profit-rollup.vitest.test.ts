/**
 * What a day of sales leaves (ProductProfitDaily), in the money of each market, on PGlite with the production schema:
 *
 *   market   the cost of a product is kept in euro and comes off in the money of the sale, at the rate of that day
 *   euro     a market in euro stays as it always was, to the cent
 *   no rate  the cost comes off as it always did until the rate comes: the limit for ads stays, never higher; then the right one counts
 *   old rate older than 30 days: it or 1 to 1, the one that leaves less for ads
 *   at once  a job that read a row before the repair and writes after it brings no old amount back, and the cost is changed once
 *   before   rows from before the repair are put right once, with what came later in them (fees, ads cost)
 * All products, prices and rates are made up.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, aroundAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
/** What happens right after a job has read the amounts of a row, once. */
const between = vi.hoisted(() => ({ run: null as (() => Promise<unknown>) | null }))
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => {
  const model = Reflect.get(database.client, p) as Record<string, (a: { select?: { cogsCents?: boolean } }) => Promise<unknown>>
  if (p !== 'productProfitDaily' || !between.run) return model
  const read = (how: 'findMany' | 'findUnique') => async (a: { select?: { cogsCents?: boolean } }) => { const row = await model[how]!(a), run = between.run; if (run && a.select?.cogsCents) { between.run = null; await run() } return row }
  return new Proxy(model, { get: (m, k) => (k === 'findMany' || k === 'findUnique' ? read(k) : Reflect.get(m, k)) })
} }) }))
// Every shop takes 15 %.
vi.mock('../amazon-real-fees.service.js', () => ({ getCachedReferralResolver: async () => ({ resolve: () => ({ pct: 0.15 }) }), getRealFbaPerUnitResolver: async () => null }))
vi.mock('../sp-api-reports.service.js', () => ({ fetchSpApiReport: async () => ({ payload: 'sku\tasin\tcurrency\testimated-fee-total\nLAMP\tB0TEST\tGBP\t3.00\n' }) }))
import { computeProductTargetAcos } from './ads-target-acos.service.js'
import { openCostMoney } from '../ads-core/cost-money.js'
import { runFbaFeesIngest } from './fba-fees-ingest.service.js'
import { fillAdSpend, putCostsInMarketMoney, runTrueProfitRollupOnce } from './true-profit-rollup.service.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

/** In a business, as on the live site: the same with business profiles on and off. */
aroundAll((run) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, run))

const db = () => database.client as any
const dayAt = (ago: number) => new Date(`${new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`)
/** Market, its money, what the lamp costs there, how much of that money one euro is. The lamp costs €40. */
const MARKETS = [['IT', 'EUR', 122, 1], ['UK', 'GBP', 100, 0.85], ['SE', 'SEK', 1399, 11.125], ['PL', 'PLN', 520, 4.3], ['TR', 'TRY', 5000, 40]] as const
let order = 0
const sell = (market: string, price: number, o: { ago?: number; pieces?: number; productId?: string; currencyCode?: string } = {}) => db().order.create({ data: {
  channel: 'AMAZON', channelOrderId: `T-${++order}`, status: 'SHIPPED', marketplace: market, currencyCode: o.currencyCode ?? 'EUR', totalPrice: price, purchaseDate: new Date(dayAt(o.ago ?? 1).getTime() + 3_600_000), customerName: 'Test', customerEmail: 'test@example.test', shippingAddress: {},
  items: { create: [{ sku: 'L', quantity: o.pieces ?? 1, price, productId: o.productId ?? 'lamp' }] },
} })
const row = (marketplace: string, productId = 'lamp') => db().productProfitDaily.findFirst({ where: { marketplace, productId } })
const roll = (ago = 1) => runTrueProfitRollupOnce({ fromDate: dayAt(ago), toDate: new Date(dayAt(ago - 1).getTime() - 1) })
const earns = async (marketplace: string) => { const r = await computeProductTargetAcos({ productId: 'lamp', marketplace, windowDays: 30 }); return r.breakevenAcos === null ? null : Math.round(r.breakevenAcos * 100) }

beforeAll(async () => {
  database = await formulaDatabase()
  for (const [code, currency] of MARKETS) await db().marketplace.create({ data: { channel: 'AMAZON', code, name: code, region: 'EU', currency, language: 'en' } })
  await db().marketplace.create({ data: { channel: 'AMAZON', code: 'CZ', name: 'CZ', region: 'EU', currency: 'CZK', language: 'en' } })
  for (const [id, costPrice] of [['lamp', '40.00'], ['costless', null]] as const) await db().product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 122, costPrice } })
}, 180_000)
afterAll(() => database?.close())
beforeEach(async () => {
  await db().orderItem.deleteMany({}); await db().order.deleteMany({}); await db().productProfitDaily.deleteMany({}); await db().fxRate.deleteMany({})
  for (const [, currency, , rate] of MARKETS) if (currency !== 'EUR') await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: currency, rate: String(rate), asOf: dayAt(25) } })
})

describe('a day of sales', () => {
  it('🔴 the cost comes off in the money of the market: €40 are 445 kr, and ads may cost 53 of 100 there, not 82', async () => {
    for (const [market, currency, price] of MARKETS) await sell(market, price, { currencyCode: currency })
    expect((await roll()).errors).toEqual([])
    expect(await Promise.all(MARKETS.map(async ([market]) => { const r = await row(market); return [market, r.grossRevenueCents, r.cogsCents, r.trueProfitCents, r.coverage.hasCostPrice] }))).toEqual([
      ['IT', 12_200, 4_000, 6_370, true], ['UK', 10_000, 3_400, 5_100, true], ['SE', 139_900, 44_500, 74_415, true], ['PL', 52_000, 17_200, 27_000, true], ['TR', 500_000, 160_000, 265_000, true],
    ])
    expect(await Promise.all(MARKETS.map(([market]) => earns(market)))).toEqual([52, 51, 53, 52, 53])
  })
  it('a market in euro is the row it always was', async () => {
    await sell('IT', 122, { pieces: 3 }); await roll()
    expect(await row('IT')).toMatchObject({ unitsSold: 3, grossRevenueCents: 36_600, cogsCents: 12_000, referralFeesCents: 5_490, trueProfitCents: 19_110, coverage: { hasCostPrice: true, costEstimated: false, hasReferralFee: true, hasFbaFee: false, hasAdSpend: false } })
    expect(Object.keys((await row('IT')).coverage)).not.toContain('costInMarketMoney')
  })
  it('an order that says EUR where nobody wrote its money: the money of its market counts', async () => {
    await sell('SE', 1399); await roll(); expect(await row('SE')).toMatchObject({ cogsCents: 44_500 })
  })
  it('the rate of the day of the sale, not the one of today', async () => {
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'SEK', rate: '12', asOf: dayAt(0) } })
    await sell('SE', 1399, { ago: 5, currencyCode: 'SEK' }); await roll(5); expect(await row('SE')).toMatchObject({ cogsCents: 44_500 })
  })
  it('🔴 a money without any rate: the row and the limit for ads stay as before the repair, and the right ones count from the run after the rate came', async () => {
    await sell('CZ', 3_000, { currencyCode: 'CZK' }); await sell('CZ', 3_000, { currencyCode: 'CZK', productId: 'costless' }); await roll()
    expect(await row('CZ')).toMatchObject({ grossRevenueCents: 300_000, cogsCents: 4_000, trueProfitCents: 251_000, coverage: { hasCostPrice: true, costEstimated: false } })
    expect(await row('CZ', 'costless')).toMatchObject({ cogsCents: 5_000, coverage: { hasCostPrice: false, costEstimated: true } })
    expect(Object.keys((await row('CZ')).coverage)).not.toContain('costInMarketMoney'); expect(await earns('CZ')).toBe(84)
    expect(await roll(3)).toMatchObject({ costsPutRight: 0, errors: [] }); expect(await earns('CZ')).toBe(84)
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'CZK', rate: '25', asOf: dayAt(0) } })
    expect(await roll(3)).toMatchObject({ costsPutRight: 2, errors: [] }); expect(await row('CZ')).toMatchObject({ cogsCents: 100_000, trueProfitCents: 155_000, coverage: { costInMarketMoney: true } })
    expect((await row('CZ', 'costless')).cogsCents).toBe(125_000); expect(await earns('CZ')).toBe(52); expect(await roll(3)).toMatchObject({ costsPutRight: 0 })
  })
  it('🔴 orders in two moneys on one day: the cost still comes off, so the sales of that day never stand without a cost', async () => {
    await sell('SE', 1399, { currencyCode: 'SEK' }); await sell('SE', 100, { currencyCode: 'GBP' }); await roll()
    expect(await row('SE')).toMatchObject({ unitsSold: 2, cogsCents: 8_000, coverage: { hasCostPrice: true } }); expect(await roll(3)).toMatchObject({ costsPutRight: 1 }); expect((await row('SE')).cogsCents).toBe(89_000)
  })
  it('🔴 a rate older than 30 days: ads never get more room from it. It or 1 to 1, whichever takes the higher cost off; the new rate counts from its day', async () => {
    const at = async (ago: number) => { await db().fxRate.updateMany({ data: { asOf: dayAt(ago) } }); await db().productProfitDaily.deleteMany({}); await roll(); return [(await row('UK')).cogsCents, (await row('SE')).cogsCents] }
    await sell('UK', 100, { currencyCode: 'GBP' }); await sell('SE', 1399, { currencyCode: 'SEK' })
    expect(await at(31)).toEqual([3_400, 44_500]); expect(await at(32)).toEqual([4_000, 44_500]); expect(await earns('UK')).toBe(45)
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'GBP', rate: '0.9', asOf: dayAt(1) } }); await roll(); expect((await row('UK')).cogsCents).toBe(3_600)
  })
  it('the estimate for a product without a cost is €50, also where the money is another one', async () => {
    await sell('SE', 1399, { currencyCode: 'SEK', productId: 'costless' }); await sell('SE', 300, { ago: 2, currencyCode: 'SEK', productId: 'costless' }); await roll(); expect(await row('SE', 'costless')).toMatchObject({ cogsCents: 55_625, coverage: { costEstimated: true, hasCostPrice: false } })
    await db().productProfitDaily.deleteMany({}); await roll(2); expect(await row('SE', 'costless')).toMatchObject({ cogsCents: 21_000 })
  })
})

describe('the rows from before', () => {
  const old = (marketplace: string, o: object = {}) => db().productProfitDaily.create({ data: { productId: 'lamp', marketplace, date: dayAt(20), unitsSold: 1, grossRevenueCents: 139_900, cogsCents: 4_000, referralFeesCents: 20_985, fbaFulfillmentFeesCents: 3_000, advertisingSpendCents: 5_000, trueProfitCents: 106_915, trueProfitMarginPct: 0.7642, coverage: { hasCostPrice: true, hasFbaFee: true, hasAdSpend: true }, ...o } })
  it('🔴 are put right with the next run, once, and keep the fees and the ads cost that came later', async () => {
    await old('SE'); expect(await earns('SE')).toBe(80)
    expect(await roll()).toMatchObject({ costsPutRight: 1, errors: [] })
    const after = await row('SE'); expect(after).toMatchObject({ cogsCents: 44_500, trueProfitCents: 66_415, fbaFulfillmentFeesCents: 3_000, advertisingSpendCents: 5_000, coverage: { hasCostPrice: true, hasFbaFee: true, hasAdSpend: true, costInMarketMoney: true } })
    expect(Number(after.trueProfitMarginPct)).toBeCloseTo(0.4747, 4); expect(await earns('SE')).toBe(51)
    expect(await roll()).toMatchObject({ costsPutRight: 0 }); expect((await row('SE')).cogsCents).toBe(44_500)
  })
  it('a new row is not taken for an old one, nor an old one in euro', async () => {
    await sell('SE', 1399, { currencyCode: 'SEK' }); await roll(); await old('IT'); expect(await roll()).toMatchObject({ costsPutRight: 0 })
    expect([(await row('SE')).cogsCents, (await row('IT')).cogsCents]).toEqual([44_500, 4_000])
  })
  it('without any coverage on them, with an estimated cost, and in a money without a rate', async () => {
    await old('SE', { coverage: undefined }); await old('PL', { grossRevenueCents: 52_000, cogsCents: 5_000, coverage: { costEstimated: true } }); await old('CZ')
    expect(await roll()).toMatchObject({ costsPutRight: 2 })
    expect([(await row('SE')).cogsCents, (await row('PL')).cogsCents]).toEqual([44_500, 21_500])
    expect(await row('CZ')).toMatchObject({ cogsCents: 4_000, trueProfitCents: 106_915, coverage: { hasCostPrice: true } }); expect((await row('PL')).coverage).toMatchObject({ costEstimated: true, hasCostPrice: false })
  })
})

describe('two jobs at once on a row from before', () => {
  /** £100, a cost of €40 that still stands as £40, a fee of £15. */
  const old = (marketplace = 'UK') => db().productProfitDaily.create({ data: { productId: 'lamp', marketplace, date: dayAt(1), unitsSold: 1, grossRevenueCents: 10_000, cogsCents: 4_000, referralFeesCents: 1_500, trueProfitCents: 4_500, coverage: { hasCostPrice: true } } })
  const repair = async () => putCostsInMarketMoney(await openCostMoney())
  it('🔴 the fees had read it before the repair and write after it: the new cost and its mark stay, and the next night changes nothing', async () => {
    await old(); between.run = repair
    expect(await runFbaFeesIngest({ marketplaceId: 'A1F83G8C2ARO7P' })).toMatchObject({ skusFound: 1, profitRowsUpdated: 1, errors: [] }); expect(between.run).toBeNull()
    const right = { cogsCents: 3_400, fbaFulfillmentFeesCents: 300, trueProfitCents: 4_800, coverage: { hasCostPrice: true, hasFbaFee: true, costInMarketMoney: true } }
    expect(await row('UK')).toMatchObject(right); expect(await repair()).toBe(0); expect(await row('UK')).toMatchObject(right)
  })
  it('🔴 the same for the ads cost', async () => {
    await old(); await db().campaign.create({ data: { id: 'c', name: 'c', type: 'SP', status: 'ENABLED', dailyBudget: '5.00', startDate: dayAt(60), marketplace: 'UK', externalCampaignId: 'X', adGroups: { create: { id: 'g', name: 'g', defaultBidCents: 30, productAds: { create: { productId: 'lamp', asin: 'B0TEST' } } } } } })
    await db().amazonAdsDailyPerformance.create({ data: { profileId: 'P', marketplace: 'UK', adProduct: 'SPONSORED_PRODUCTS', entityType: 'CAMPAIGN', entityId: 'X', localEntityId: 'c', date: dayAt(1), currencyCode: 'GBP', costMicros: 7_000_000n, reportedAt: new Date() } })
    try {
      between.run = repair; expect(await fillAdSpend(dayAt(1))).toEqual({ productsUpdated: 1, errors: [] }); expect(between.run).toBeNull()
      const right = { cogsCents: 3_400, advertisingSpendCents: 700, trueProfitCents: 4_400, coverage: { hasAdSpend: true, costInMarketMoney: true } }
      expect(await row('UK')).toMatchObject(right); expect(await repair()).toBe(0); expect(await row('UK')).toMatchObject(right)
    } finally { await db().amazonAdsDailyPerformance.deleteMany({}); await db().campaign.deleteMany({}) }
  })
  it('🔴 the ads cost comes while the repair counts: what is left holds both', async () => {
    await old(); between.run = () => db().productProfitDaily.updateMany({ data: { advertisingSpendCents: 700, trueProfitCents: 3_800, coverage: { hasCostPrice: true, hasAdSpend: true } } })
    expect(await repair()).toBe(1); expect(await row('UK')).toMatchObject({ cogsCents: 3_400, advertisingSpendCents: 700, trueProfitCents: 4_400, coverage: { hasAdSpend: true, costInMarketMoney: true } })
  })
  it('two runs at once: the cost is changed once, and only the run that did it counts it', async () => {
    await old(); let other = -1; between.run = async () => { other = await repair() }
    expect([await repair(), other]).toEqual([0, 1]); expect(await row('UK')).toMatchObject({ cogsCents: 3_400, trueProfitCents: 5_100 })
  })
  it('nobody writes such a row past this way', () => {
    const src = join(import.meta.dirname, '../..'), files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    expect(files.filter((f) => /productProfitDaily\s*\.update(Many)?\(/.test(readFileSync(join(src, f), 'utf8')))).toEqual(['services/advertising/profit-row.ts'])
  })
  it('a market of eBay with its money in the name is put right; the bucket of all its orders stays as it is', async () => {
    await db().marketplace.create({ data: { channel: 'EBAY', code: 'UK', name: 'eBay UK', region: 'EU', currency: 'GBP', language: 'en' } })
    await old('EBAY_GB'); await old('EBAY-GLOBAL'); expect(await repair()).toBe(1)
    expect([(await row('EBAY_GB')).cogsCents, (await row('EBAY-GLOBAL')).cogsCents]).toEqual([3_400, 4_000])
  })
})
