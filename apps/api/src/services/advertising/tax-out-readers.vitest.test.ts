/**
 * Every reader of "what a sale leaves for ads" on Amazon, on a real PostgreSQL (PGlite), with the switch off and on:
 *
 *   off   the number is the one it always was, and the one without tax stands beside it
 *   on    the number without tax is in force, in a market where it is proven what the ads report counts
 *   held  not proven, or no tax rate: the number of today, also with the switch on
 *   kept  the stored rows keep their meaning: rules and shared budgets read them
 */
import { afterAll, aroundAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
const tax = vi.hoisted(() => ({ on: false, proven: {} as Record<string, 'without_tax' | 'with_tax'>, /** The markets that the press showed. */ pressed: 'all' as 'all' | string[] }))
vi.mock('../ads-core/market-tax.js', async (original) => {
  const real = await original<typeof import('../ads-core/market-tax.js')>()
  return { ...real, openTax: async (shop: 'AMAZON' | 'EBAY') => real.taxView(shop, tax.on, await real.knownTax(shop), tax.proven, tax.pressed) }
})

import { pieceLimit } from '@nexus/shared/ads-left'
import { goalTogether, moneyTogether, taxPair } from '@nexus/shared/ads-limit'
import { openTax } from '../ads-core/market-tax.js'
import { breakevenByProduct, computeAdGroupTargetAcos, computeProductTargetAcos } from './ads-target-acos.service.js'
import { recipeFacts } from './ads-playbook/write.js'
import { loadOverrideSources } from './bid-brain/load.js'
import { breakEvenPct, losesOver, profitRows, saleLimit } from './manager/profit.js'
import type { ManagerPlace } from './manager/scope.js'
import { limitAnswer, limitAcosOf, limitsOf } from './money-pages/shared.js'
import { amazonPlaces } from './places/amazon.js'
import { howOf } from './products/pure.js'
import { addProfit, profitShown } from './profit-shown.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

/** In a business, as on the live site: the same with business profiles on and off. */
aroundAll((run) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, run))

const db = () => database.client as any
const day = (ago: number) => new Date(new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10) + 'T00:00:00Z')
/** Sold for 122.00 with 22 % tax inside, cost 40.00, fee 18.30: 52.2 % of the price seems left, 41.7 % of the price without tax is. */
const SALE = { grossRevenueCents: 12_200, cogsCents: 4_000, referralFeesCents: 1_830, trueProfitCents: 6_370, unitsSold: 1 }

beforeAll(async () => {
  database = await formulaDatabase()
  const market = (code: string, vatRate: number | null, taxInclusive = true) => db().marketplace.create({ data: { channel: 'AMAZON', code, name: code, region: 'EU', currency: 'EUR', language: 'it', vatRate, taxInclusive } })
  await market('IT', 22); await market('UK', 20); await market('PT', null, false)
  for (const id of ['lamp', 'vase', 'poor', 'nocost']) await db().product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 122 } })
  const sold = (productId: string, marketplace: string, o: object = {}) => db().productProfitDaily.create({ data: { productId, marketplace, date: day(5), ...SALE, coverage: { hasCostPrice: true }, ...o } })
  await sold('lamp', 'IT'); await sold('lamp', 'GB'); await sold('lamp', 'PT')
  await sold('vase', 'IT', { grossRevenueCents: 36_600, cogsCents: 24_000, referralFeesCents: 5_490, trueProfitCents: 7_110 })
  await sold('poor', 'IT', { cogsCents: 9_000, trueProfitCents: 1_370 })
  await sold('nocost', 'IT', { cogsCents: 0, trueProfitCents: null })
  await db().campaign.create({ data: { id: 'c1', name: 'c1', type: 'SP', status: 'ENABLED', dailyBudget: '5.00', startDate: day(60), marketplace: 'IT', externalCampaignId: 'X1' } })
  await db().adGroup.create({ data: { id: 'g1', campaignId: 'c1', name: 'g1', defaultBidCents: 30 } })
  for (const p of ['lamp', 'vase']) await db().adProductAd.create({ data: { id: `ad-${p}`, adGroupId: 'g1', productId: p, asin: `A-${p}` } })
}, 60_000)
afterAll(() => database?.close())
beforeEach(() => { tax.on = false; tax.proven = {}; tax.pressed = 'all' })
const switchOn = (proven: typeof tax.proven = { IT: 'without_tax', UK: 'without_tax' }) => { tax.on = true; tax.proven = proven }

const one = async (id: string, markets = ['IT']) => (await breakevenByProduct([id], markets)).get(id)

describe('the break-even of a product', () => {
  it('off: the number of today, the one without tax beside it', async () => {
    const x = await one('lamp')
    expect(x!.breakevenAcos).toBeCloseTo(0.5221, 4)
    expect(x!.limit).toMatchObject({ withoutTax: expect.closeTo(0.417, 4), held: 'off' })
  })
  it('on: the one without tax', async () => {
    switchOn()
    expect((await one('lamp'))!.breakevenAcos).toBeCloseTo(0.417, 4)
    expect((await one('poor'))!).toMatchObject({ breakevenAcos: 0, limit: { today: expect.closeTo(0.1123, 4) } })
    // GB in the rows, UK in the table of markets.
    expect((await one('lamp', ['GB', 'UK']))!.breakevenAcos).toBeCloseTo(1 - 5_830 / (12_200 / 1.2), 4)
  })
  it('on, but not proven what the ads report counts, or no tax rate: the number of today', async () => {
    switchOn({})
    expect((await one('lamp'))!).toMatchObject({ breakevenAcos: expect.closeTo(0.5221, 4), limit: { held: 'not_proven' } })
    switchOn({ PT: 'without_tax' })
    expect((await one('lamp', ['PT']))!).toMatchObject({ breakevenAcos: expect.closeTo(0.5221, 4), limit: { held: 'no_rate', withoutTax: null } })
  })
  it('a product without a cost has no number, on and off', async () => {
    expect(await one('nocost')).toBeUndefined()
    switchOn()
    expect(await one('nocost')).toBeUndefined()
  })
})

describe('targets', () => {
  it('the target of a product and of an ad group follow the number in force', async () => {
    const target = () => computeProductTargetAcos({ productId: 'lamp', marketplace: 'IT', mode: 'profit' }), group = () => computeAdGroupTargetAcos('g1', { marketplace: 'IT', mode: 'profit' })
    const [was, wasGroup] = [await target(), await group()]
    expect(was).toMatchObject({ basis: 'profit-data', targetAcos: expect.closeTo(0.5221 * 0.65, 4) })
    switchOn()
    expect(await target()).toMatchObject({ basis: 'profit-data', targetAcos: expect.closeTo(0.417 * 0.65, 4), limit: { today: was.breakevenAcos } })
    expect((await group()).targetAcos!).toBeLessThan(wasGroup.targetAcos!)
  })
  it('over all markets at once there is no one tax rate: the number of today', async () => {
    switchOn()
    expect((await computeProductTargetAcos({ productId: 'lamp' })).limit).toMatchObject({ held: 'no_rate' })
  })
  it('without a cost the target stays the documented 30 %, on and off', async () => {
    switchOn()
    expect(await computeProductTargetAcos({ productId: 'nocost', marketplace: 'IT' })).toMatchObject({ basis: 'fallback', targetAcos: 0.3, limit: null })
  })
})

describe('the bid brain', () => {
  const sources = () => loadOverrideSources(
    { market: 'IT', adGroups: new Map([['g1', { id: 'g1', campaignId: 'c1', productIds: ['lamp', 'vase'], families: ['lamp', 'vase'] }]]), campaigns: new Map(), targets: [], evidence: new Map(), prices: new Map() } as never,
    { campaignIds: ['c1'], groupIds: ['g1'], strategy: new Map(), previous: new Map(), marketplaces: ['IT'] },
  )
  it('off: one number, and nothing new reaches a decision', async () => {
    const s = await sources()
    expect(s.breakEven!.get('g1')).toBeCloseTo((6_370 + 7_110) / 48_800, 4)
    expect(s).not.toHaveProperty('breakEvenToday')
  })
  it('on: the lower one in force, the one of today for the cap of an own target', async () => {
    switchOn()
    const s = await sources()
    expect(s.breakEvenToday!.get('g1')).toBeCloseTo(0.2762, 4)
    expect(s.breakEven!.get('g1')).toBeCloseTo((0.417 * 12_200 + (1 - 29_490 / 30_000) * 36_600) / 48_800, 4)
  })
})

describe('the playbook, at enrolment', () => {
  it('makes its targets from the number in force and names the other one', async () => {
    expect(await recipeFacts('IT', 'AMAZON', 'lamp', null)).toMatchObject({ facts: { breakEvenPct: 52 }, from: { breakEvenAcosPct: 52, breakEvenAcosWithoutTaxPct: 42 } })
    switchOn()
    expect(await recipeFacts('IT', 'AMAZON', 'lamp', null)).toMatchObject({ facts: { breakEvenPct: 42 }, from: { breakEvenAcosPct: 42, breakEvenAcosWithTaxPct: 52 } })
  })
})

/**
 * One product of several loses money before any ad. The lamp leaves 6,370 of 12,200; the sink costs 12,830 for the same price. The mean
 * of the single limits counts the sink as "nothing left": 26.1 %. Added up, without the tax, 1,340 of 20,000 are left: 6.7 %.
 */
describe('🔴 a product that loses money, together with one that earns', () => {
  const OLD = 6_370 / 12_200 / 2, RIGHT = 1_340 / 20_000
  beforeAll(async () => {
    await db().product.create({ data: { id: 'sink', sku: 'SINK', name: 'sink', basePrice: 122 } })
    await db().productProfitDaily.create({ data: { productId: 'sink', marketplace: 'IT', date: day(5), ...SALE, cogsCents: 11_000, trueProfitCents: -630, coverage: { hasCostPrice: true } } })
    await db().campaign.create({ data: { id: 'c2', name: 'c2', type: 'SP', status: 'ENABLED', dailyBudget: '5.00', startDate: day(60), marketplace: 'IT', externalCampaignId: 'X2' } })
    await db().adGroup.create({ data: { id: 'g2', campaignId: 'c2', name: 'g2', defaultBidCents: 30 } })
    for (const p of ['lamp', 'sink']) await db().adProductAd.create({ data: { id: `ad2-${p}`, adGroupId: 'g2', productId: p, asin: `A2-${p}` } })
  })
  const target = async () => (await computeAdGroupTargetAcos('g2', { marketplace: 'IT', mode: 'profit' })).targetAcos!
  const brain = async () => loadOverrideSources(
    { market: 'IT', adGroups: new Map([['g2', { id: 'g2', campaignId: 'c2', productIds: ['lamp', 'sink'], families: ['lamp', 'sink'] }]]), campaigns: new Map(), targets: [], evidence: new Map(), prices: new Map() } as never,
    { campaignIds: ['c2'], groupIds: ['g2'], strategy: new Map(), previous: new Map(), marketplaces: ['IT'] },
  )
  it('off: every engine takes the number of today, to the last digit', async () => {
    // The mean of the targets: the sink counts there with the lowest one, 5 %.
    expect(await target()).toBe(((6_370 / 12_200) * 0.65 * 12_200 + 0.05 * 12_200) / 24_400)
    expect((await brain()).breakEven!.get('g2')).toBe(Math.round(OLD * 10_000) / 10_000)
    expect(limitAnswer((await limitsOf([{ id: 'c2', marketplace: 'IT' }])).get('c2'))).toEqual({ limitAcosPct: 26.1, limitAcosTax: { withTax: 26.1, withoutTax: 6.7, held: 'off', loses: 1 } })
  })
  it('on: the loss takes from the other product', async () => {
    switchOn()
    expect(await target()).toBeCloseTo(0.05, 10)
    const s = await brain(); expect([s.breakEven!.get('g2'), s.breakEvenToday!.get('g2')]).toEqual([RIGHT, Math.round(OLD * 10_000) / 10_000])
    expect(limitAnswer((await limitsOf([{ id: 'c2', marketplace: 'IT' }])).get('c2'))).toEqual({ limitAcosPct: 6.7, limitAcosTax: { withTax: 26.1, withoutTax: 6.7, held: null, loses: 1 } })
  })
  it('on, but the market is not proven: the number of today, the loss still not counted', async () => {
    const was = [await target(), (await brain()).breakEven!.get('g2')]; switchOn({})
    expect([await target(), (await brain()).breakEven!.get('g2')]).toEqual(was)
  })
  it('the playbook, for a product with two sizes, one of them with a loss', async () => {
    await db().product.updateMany({ where: { id: { in: ['lamp', 'sink'] } }, data: { parentId: 'vase' } })
    await db().productProfitDaily.updateMany({ where: { productId: 'vase' }, data: { marketplace: 'XX' } })
    try {
      expect((await recipeFacts('IT', 'AMAZON', 'vase', null)).facts.breakEvenPct).toBe(26); switchOn(); expect((await recipeFacts('IT', 'AMAZON', 'vase', null)).facts.breakEvenPct).toBe(7)
    } finally {
      await db().product.updateMany({ where: { id: { in: ['lamp', 'sink'] } }, data: { parentId: null } }); await db().productProfitDaily.updateMany({ where: { productId: 'vase' }, data: { marketplace: 'IT' } })
    }
  })
})

describe('the pages', () => {
  const place = (market: string): ManagerPlace => ({ id: `amazon-${market}`, channel: 'AMAZON', market, currency: 'EUR', raws: [market] }) as unknown as ManagerPlace
  it('"loses money over": both numbers, and the one in force', async () => {
    const over = async () => (await losesOver(['lamp'], [place('IT')], day(30), day(0)))('lamp', 'amazon-IT')
    expect(await over()).toEqual({ pct: 52.21, tax: { withTax: 52.21, withoutTax: 41.7, held: 'off' } })
    switchOn()
    expect(await over()).toEqual({ pct: 41.7, tax: { withTax: 52.21, withoutTax: 41.7, held: null } })
  })
  it('🔴 off: the number of the lists is the one of before the switch came, to its last digit: 50.48 rounds to 50, said as 50.5 it would be 51', async () => {
    const at = { ...(await profitRows([place('IT')], day(30), day(0), ['lamp']))[0]!, knownCents: 10_000, soldCents: 10_000 }
    for (const leftCents of [5_048, 4_745, 3_847, 3_445, 4_146, 0, -300]) expect(saleLimit([{ ...at, leftCents }], 10_000)!.pct).toBe(breakEvenPct(10_000, leftCents, 10_000))
  })
  it('🔴 the switch is on, but the press left this market out: every page says why the lower number does not count yet', async () => {
    const said = async () => ({
      list: (await losesOver(['lamp'], [place('IT')], day(30), day(0)))('lamp', 'amazon-IT')!.tax!.held, product: (await one('lamp'))!.limit.held, campaign: limitAnswer((await limitsOf([{ id: 'c1', marketplace: 'IT' }])).get('c1')).limitAcosTax!.held,
      piece: pieceLimit({ priceCents: 12_200, taxCents: 2_200, costCents: 4_000, feeCents: 1_830, shippingCents: 0, returnsCents: 0 }, howOf(await openTax('AMAZON'), 'IT')).held,
    }), all = (held: string) => ({ list: held, product: held, campaign: held, piece: held })
    const numbers = async () => { const x = (await one('lamp'))!; return [x.breakevenAcos, x.grossRevenueCents, x.sold.leftCents, x.sold.taxCents, x.limit.today, x.limit.withoutTax, x.limit.inForce] }
    expect(await said()).toEqual(all('off')); const off = await numbers()
    switchOn({}); tax.pressed = ['UK']; expect(await said()).toEqual(all('not_proven')); expect(await numbers()).toEqual(off)
    switchOn(); expect(await said()).toEqual(all('waits')); expect(await numbers()).toEqual(off)
  })
  it('🔴 a product in several markets says the number of the summary of the places: each market with the one that is in force there', async () => {
    const at = async (markets: string[]) => {
      const list = saleLimit(await profitRows(markets.map(place), day(30), day(0), ['lamp']), 12_200 * markets.length)
      const own = markets.map((market) => ({ id: `amazon-${market}`, channel: 'AMAZON', market, currency: 'EUR', readDays: new Set<string>() })), profit = (await amazonPlaces.shop!(own as never, day(30).toISOString().slice(0, 10), day(0).toISOString().slice(0, 10))).profit
      const parts = markets.map((m) => { const r = profit.filter((x) => x.place === `amazon-${m}`); return { id: m, grossCents: 12_200, leftCents: 6_370, taxCents: r[0]!.taxCents == null ? null : r[0]!.taxCents * (12_200 / r[0]!.knownSalesCents), on: r[0]!.limitOut, counts: r[0]!.counts } })
      const { limit } = goalTogether(parts), pct = (x: number) => Math.round(x * 10_000) / 100; return [list, { pct: pct(limit!.inForce), tax: taxPair(limit, pct) }]
    }
    // PT has no tax rate: it keeps 52.2, Italy has 41.7 without the tax, together 47.0. There is no second number for both of them.
    switchOn(); let [list, places] = await at(['IT', 'PT']); expect(list).toEqual({ pct: 46.96, tax: undefined }); expect(places).toEqual(list)
    // UK is not proven: the same, and both numbers are known.
    switchOn({ IT: 'without_tax' }); [list, places] = await at(['IT', 'GB']); expect(list).toEqual({ pct: 46.96, tax: { withTax: 52.21, withoutTax: 42.18, held: 'not_proven' } }); expect(places).toEqual(list)
  })
  it('🔴 one market without a tax rate: the days add up to the sum, for the tax goes off where it is known', () => {
    const day1 = [{ leftCents: 6_370, taxCents: 2_200, on: true }, { leftCents: 6_370, taxCents: null, on: true }], sum = moneyTogether([...day1, ...day1])
    expect(sum).toEqual({ today: 25_480, withoutTax: null, inForce: 21_080, held: 'no_rate' }); expect(2 * moneyTogether(day1).inForce).toBe(sum.inForce)
    expect(moneyTogether(day1.slice(0, 1))).toEqual({ today: 6_370, withoutTax: 4_170, inForce: 4_170, held: null }); expect(moneyTogether([{ ...day1[0]!, on: false }])).toMatchObject({ inForce: 6_370, held: 'off' })
  })
  it('"earns up to" of a campaign', async () => {
    const campaigns = [{ id: 'c1', marketplace: 'IT' }]
    expect(limitAnswer((await limitsOf(campaigns)).get('c1'))).toEqual({ limitAcosPct: 27.6, limitAcosTax: { withTax: 27.6, withoutTax: 11.7, held: 'off' } })
    switchOn()
    expect(limitAnswer((await limitsOf(campaigns)).get('c1'))).toEqual({ limitAcosPct: 11.7, limitAcosTax: { withTax: 27.6, withoutTax: 11.7, held: null } })
    expect((await limitAcosOf(campaigns)).get('c1')).toBe(11.7)
    expect(limitAnswer(undefined)).toEqual({ limitAcosPct: null })
  })
  it('the profit of a place carries the tax inside its sales, and says when it is out', async () => {
    const facts = async () => (await amazonPlaces.shop!([{ id: 'amazon-IT', channel: 'AMAZON', market: 'IT', currency: 'EUR', hasAds: true }], day(30).toISOString().slice(0, 10), day(0).toISOString().slice(0, 10))).profit[0]!
    // The rows with a known profit: 12,200 + 36,600 + 12,200, and 12,200 that lost 630.
    expect(await facts()).toMatchObject({ profitBeforeAdsCents: 14_220, knownSalesCents: 73_200, taxCents: expect.closeTo(13_200, 6), taxOut: false })
    switchOn({})
    // Money needs no proof of what the ads report counts: the tax is not ours either way.
    expect((await facts()).taxOut).toBe(true)
  })
  it('stored profit is shown without the tax, the sales stay what the buyers paid, and nothing is written', async () => {
    const stored = { marketplace: 'IT', grossRevenueCents: 12_200, trueProfitCents: 6_370 }
    expect(await profitShown([stored])).toEqual([{ ...stored, keptCents: 12_200 }])
    switchOn()
    expect(await profitShown([stored, { ...stored, marketplace: 'PT' }, { ...stored, trueProfitCents: null }])).toEqual([
      { ...stored, trueProfitCents: 4_170, keptCents: 10_000 }, { ...stored, marketplace: 'PT', keptCents: 12_200 }, { ...stored, trueProfitCents: null, keptCents: 10_000 },
    ])
    expect(addProfit(await profitShown([stored, { ...stored, trueProfitCents: null }]))).toEqual({ profitCents: 4_170, keptCents: 20_000 })
    expect(addProfit([])).toEqual({ profitCents: null, keptCents: 0 })
    expect((await db().productProfitDaily.findFirst({ where: { productId: 'lamp', marketplace: 'IT' } })).trueProfitCents).toBe(6_370)
  })
})
