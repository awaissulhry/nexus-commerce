/**
 * With both switches off, every number of "what a sale leaves for ads" is the one of before the switch came, to its last digit: for each
 * product of a whole shop, not for examples. The shop is made up by a fixed row of random numbers: five markets with their own tax, one
 * without a tax rate, products that lose money, that have no cost or only a guess, and returns without a sale. What stood there before is
 * written out below in plain sums (`before`), and reads none of the code that it checks.
 *
 *   lists     "loses over" of a product in one market, and in several: added up, two digits
 *   makers    each picked product, and all under one goal: added up, three digits of a part of 1
 *   places    the sums of the places: added up, one digit
 *   engines   the mean of the single limits, a loss counted as 0: campaigns, ad groups, the brain
 */
import { afterAll, aroundAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))

import { openTax } from '../ads-core/market-tax.js'
import { breakevenByProduct, computeAdGroupTargetAcos, computeProductTargetAcos } from './ads-target-acos.service.js'
import { loadOverrideSources } from './bid-brain/load.js'
import { earnsOf } from './makers/earns.js'
import { losesOver, profitRows, saleLimit } from './manager/profit.js'
import type { ManagerPlace } from './manager/scope.js'
import { limitAnswer, limitsOf } from './money-pages/shared.js'
import { amazonPlaces } from './places/amazon.js'
import { daysOf, summarize, type PlaceRow } from './places/sums.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

/** In a business, as on the live site: the same with business profiles on and off. */
aroundAll((run) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, run))

const db = () => database.client as any
const day = (ago: number) => new Date(`${new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`), iso = (d: Date) => d.toISOString().slice(0, 10)
let seed = 20_261_228
const next = () => { seed = (seed * 16_807) % 2_147_483_647; return seed / 2_147_483_647 }, upTo = (n: number) => Math.floor(next() * n)
const MARKETS = [['IT', 22], ['DE', 19], ['FR', 20], ['ES', 21], ['NL', null]] as const, IDS = Array.from({ length: 90 }, (_, i) => `p${i}`)
interface Row { productId: string; marketplace: string; date: Date; unitsSold: number; grossRevenueCents: number; cogsCents: number; referralFeesCents: number; fbaFulfillmentFeesCents: number; fbaStorageFeesCents: number; returnsRefundsCents: number; otherFeesCents: number; trueProfitCents: number | null; coverage: { hasCostPrice: boolean; costEstimated: boolean } }
const rows: Row[] = IDS.flatMap((productId) => MARKETS.flatMap(([marketplace]) => {
  if (next() < 0.25) return []
  const price = 500 + upTo(30_000), cost = Math.round(price * (0.1 + next() * 0.95)), costless = next() < 0.12, guessed = !costless && next() < 0.1
  return [3, 8, 15].slice(0, 1 + upTo(3)).map((ago): Row => {
    const unitsSold = next() < 0.08 ? 0 : 1 + upTo(6), gross = price * unitsSold, r = { grossRevenueCents: gross, cogsCents: costless ? 0 : cost * unitsSold, referralFeesCents: Math.round(gross * 0.15), fbaFulfillmentFeesCents: 310 * unitsSold, fbaStorageFeesCents: upTo(60), returnsRefundsCents: next() < 0.2 ? upTo(price) : 0, otherFeesCents: upTo(20) }
    return { productId, marketplace, date: day(ago), unitsSold, ...r, trueProfitCents: costless ? null : leftOf(r), coverage: { hasCostPrice: !costless && !guessed, costEstimated: guessed } }
  })
}))
const groups = Array.from({ length: 60 }, (_, i) => ({ id: `g${i}`, market: MARKETS[i % MARKETS.length]![0], products: [...new Set(Array.from({ length: 1 + upTo(5) }, () => IDS[upTo(IDS.length)]!))] }))

// ── What stood there before ──────────────────────────────────────────────────
type Money = Pick<Row, 'grossRevenueCents' | 'cogsCents' | 'referralFeesCents' | 'fbaFulfillmentFeesCents' | 'fbaStorageFeesCents' | 'returnsRefundsCents' | 'otherFeesCents'>
function leftOf(r: Money): number { return r.grossRevenueCents - r.cogsCents - r.referralFeesCents - r.fbaFulfillmentFeesCents - r.fbaStorageFeesCents - r.returnsRefundsCents - r.otherFeesCents }
const add = (list: readonly Row[], of: (r: Row) => number) => list.reduce((n, r) => n + of(r), 0), gross = (r: Row) => r.grossRevenueCents
const before = {
  rows: (products: readonly string[], markets: readonly string[]) => rows.filter((r) => products.includes(r.productId) && markets.includes(r.marketplace)),
  /** The lists: nothing under 80 % of sales with a known cost. */
  loses(list: readonly Row[]): number | null {
    const known = list.filter((r) => r.trueProfitCents !== null), k = add(known, gross), sold = add(list, gross)
    return k > 0 && sold > 0 && (k / sold) * 100 >= 80 ? Math.round(Math.max(0, add(known, leftOf) / k) * 100 * 100) / 100 : null
  },
  /** One product of an engine: sold, with a cost that is not only a guess; the part of a sale that is left, never under 0. */
  one(id: string, market: string): { be: number; gross: number; left: number } | null {
    const own = this.rows([id], [market]), g = add(own, gross); if (!own.length || g <= 0 || add(own, (r) => r.cogsCents) <= 0 || own.every((r) => r.coverage.costEstimated)) return null
    const left = add(own, leftOf); return { be: left <= 0 ? 0 : left / g, gross: g, left }
  },
  mean(products: readonly string[], market: string): number | null {
    const known = products.flatMap((id) => this.one(id, market) ?? []), g = known.reduce((n, x) => n + x.gross, 0)
    return g > 0 ? known.reduce((n, x) => n + x.be * x.gross, 0) / g : null
  },
}

beforeAll(async () => {
  database = await formulaDatabase()
  for (const [code, vatRate] of MARKETS) await db().marketplace.create({ data: { channel: 'AMAZON', code, name: code, region: 'EU', currency: 'EUR', language: 'en', vatRate, taxInclusive: vatRate !== null } })
  await db().product.createMany({ data: IDS.map((id) => ({ id, sku: id.toUpperCase(), name: id, basePrice: 20 })) }); await db().productProfitDaily.createMany({ data: rows })
  await db().campaign.createMany({ data: groups.map((g) => ({ id: `c-${g.id}`, name: g.id, type: 'SP', status: 'ENABLED', dailyBudget: '5.00', startDate: day(60), marketplace: g.market, externalCampaignId: `X-${g.id}` })) })
  await db().adGroup.createMany({ data: groups.map((g) => ({ id: g.id, campaignId: `c-${g.id}`, name: g.id, defaultBidCents: 30 })) })
  await db().adProductAd.createMany({ data: groups.flatMap((g) => g.products.map((p) => ({ id: `${g.id}-${p}`, adGroupId: g.id, productId: p, asin: `${g.id}-${p}` }))) })
}, 120_000)
afterAll(() => database?.close())

const place = (market: string) => ({ id: `amazon-${market}`, channel: 'AMAZON', market, currency: 'EUR', raws: [market], hasAds: true }) as unknown as ManagerPlace & PlaceRow, ALL = MARKETS.map(([m]) => m)
describe('🔴 the switches are off: the whole shop says what it said before', () => {
  it('the shop has what it needs: losses, products without a cost, and one that loses in one market and earns in another', async () => {
    expect((await openTax('AMAZON')).on).toBe(false); expect((await openTax('EBAY')).on).toBe(false)
    const one = IDS.flatMap((id) => ALL.flatMap((m) => { const x = before.one(id, m); return x ? [{ id, ...x }] : [] }))
    expect(one.filter((x) => x.left < 0).length).toBeGreaterThan(25); expect(rows.filter((r) => r.trueProfitCents === null).length).toBeGreaterThan(25)
    expect(IDS.filter((id) => { const own = one.filter((x) => x.id === id); return own.some((x) => x.left < 0) && own.some((x) => x.left > 0) }).length).toBeGreaterThan(5)
  })
  it('the lists: each product in each market, and in several markets together', async () => {
    const over = await losesOver(IDS, ALL.map(place), day(30), day(0)), every = await profitRows(ALL.map(place), day(30), day(0), IDS), was: unknown[] = [], is: unknown[] = []
    for (const id of IDS) for (const some of [...ALL.map((m) => [m]), ALL, ['IT', 'DE'], ['FR', 'NL']]) {
      const list = before.rows([id], some), here = every.filter((r) => r.productId === id && some.includes(r.place.slice(7) as never)); if (!list.length) continue
      was.push([id, some.join(), before.loses(list)]); is.push([id, some.join(), saleLimit(here, add(list, gross))?.pct ?? null])
      if (some.length === 1) { was.push([id, some[0], 'alone', before.loses(list)]); is.push([id, some[0], 'alone', over(id, `amazon-${some[0]}`)?.pct ?? null]) }
    }
    expect(was.length).toBeGreaterThan(700); expect(is).toEqual(was)
  })
  it('the makers: each picked product, and the goal for all of them', async () => {
    const part = (x: number) => Math.round(x * 1000) / 1000
    for (const g of groups) {
      const known = g.products.flatMap((id) => { const x = before.one(id, g.market); return x ? [{ id, ...x }] : [] }), sold = known.reduce((n, x) => n + x.gross, 0), said = await earnsOf(g.products, g.market)
      expect(Object.fromEntries(Object.entries(said.items).map(([id, x]) => [id, x.earns])), g.id).toEqual(Object.fromEntries(known.map((x) => [x.id, part(x.be)])))
      expect(said.all?.earns, g.id).toBe(known.length ? part(Math.max(0, known.reduce((n, x) => n + x.left, 0) / sold)) : undefined)
    }
  })
  it('the sums of the places, for one market and for several', async () => {
    const from = iso(day(30)), to = iso(day(0))
    for (const some of [...ALL.map((m) => [m]), ALL, ['IT', 'DE'], ['ES', 'NL', 'FR']]) {
      const places = some.map(place), shop = await amazonPlaces.shop!(places, from, to), list = before.rows(IDS, some).filter((r) => r.trueProfitCents !== null), known = add(list, gross)
      const every = daysOf(from, to), of = <T>(what: (m: string) => T) => new Map(some.map((m) => [`amazon-${m}`, what(m)] as const))
      const sales = some.map((m) => ({ channel: 'AMAZON', place: `amazon-${m}`, date: iso(day(3)), currency: 'EUR', grossRevenueCents: add(list.filter((r) => r.marketplace === m), gross) }))
      const facts = { ads: [], readDays: of(() => new Set(every)), shop: sales, shopKnown: of(() => ({ from, through: to })), profit: shop.profit, profitChannels: new Set(['AMAZON']) }
      const s = summarize({ window: { from, to, days: every.length }, comparison: null, places, every: places, cards: [amazonPlaces.card], split: 'none', unknown: [], noMarket: [], facts }).shop.profit.sums[0]!
      expect([s.leavesPct, s.profitBeforeAdsCents], some.join()).toEqual([Math.round(Math.max(0, add(list, leftOf) / known) * 1000) / 10, add(list, leftOf)])
    }
  })
  it('the engines: a product, a campaign, the target of an ad group and the brain', async () => {
    for (const [m] of MARKETS) { const all = await breakevenByProduct(IDS, [m]); expect(Object.fromEntries([...all].map(([id, x]) => [id, x.breakevenAcos])), m).toEqual(Object.fromEntries(IDS.flatMap((id) => { const x = before.one(id, m); return x ? [[id, x.be]] : [] }))) }
    const limits = await limitsOf(groups.map((g) => ({ id: `c-${g.id}`, marketplace: g.market })))
    const target = (be: number) => Math.max(0.05, Math.min(1.5, be * (1 - 0.35)))
    for (const g of groups) {
      const mean = before.mean(g.products, g.market), known = g.products.flatMap((id) => before.one(id, g.market) ?? [])
      expect(limitAnswer(limits.get(`c-${g.id}`)).limitAcosPct, g.id).toBe(mean === null ? null : Math.round(mean * 1000) / 10)
      const said = (await computeAdGroupTargetAcos(g.id, { marketplace: g.market, mode: 'profit' })).targetAcos
      if (!known.length) expect(said, g.id).toBeNull(); else expect(said, g.id).toBeCloseTo(known.reduce((n, x) => n + target(x.be) * x.gross, 0) / known.reduce((n, x) => n + x.gross, 0), 12)
    }
    for (const id of IDS.slice(0, 40)) { const r = await computeProductTargetAcos({ productId: id, marketplace: 'IT', mode: 'profit' }), x = before.one(id, 'IT'); expect([r.breakevenAcos, r.targetAcos], id).toEqual(x ? [x.be, target(x.be)] : [null, 0.3]) }
    for (const [m] of MARKETS) {
      const own = groups.filter((g) => g.market === m)
      const s = await loadOverrideSources({ market: m, adGroups: new Map(own.map((g) => [g.id, { id: g.id, campaignId: `c-${g.id}`, productIds: g.products, families: g.products }])), campaigns: new Map(), targets: [], evidence: new Map(), prices: new Map() } as never, { campaignIds: own.map((g) => `c-${g.id}`), groupIds: own.map((g) => g.id), strategy: new Map(), previous: new Map(), marketplaces: [m] })
      expect(s).not.toHaveProperty('breakEvenToday')
      for (const g of own) { const mean = before.mean(g.products, m); expect(s.breakEven!.get(g.id), g.id).toBe(mean === null ? undefined : Math.round(mean * 10_000) / 10_000) }
    }
  }, 60_000)
})
