/**
 * What a sale leaves for ads on eBay with the sales tax taken out, from the nightly rebuild to the rate eBay gets (PGlite, production
 * schema; eBay's Marketing API is a recorder, nothing leaves the test):
 *
 *   rebuild   writes both numbers, and into the one that every reader reads the one in force; off again, the old one stands again
 *   rules     never set a rate over the limit in force, and the part of a fall that comes from the tax goes a quarter at a time
 *   ads out   a rule that takes ads out judges as before: taking the tax out ends no ad
 *   off       everything as it was
 *   rate      a person sets another tax rate for the country: the limits follow with a line in the log, a rate goes up in steps too
 *   waiting   before the first run after the migration each page counts the second number itself
 */
import { afterAll, aroundAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const api = vi.hoisted(() => ({
  bulkUpdateAdsBidApi: vi.fn(async (_token: string, _campaign: string, items: Array<{ listingId: string; bidPercentage: string }>) => items.map((i) => ({ key: i.listingId, ok: true }))),
  bulkDeleteAdsApi: vi.fn(async (_token: string, _campaign: string, ids: string[]) => ids.map((id) => ({ key: id, ok: true }))),
}))
vi.mock('./ebay-ads-api.service.js', async (original) => ({ ...await original<object>(), getEbayAdsAuthFor: vi.fn(async () => ({ token: 'test' })), ...api }))
vi.mock('./marketing-write-gate.js', async (original) => ({ ...await original<object>(), checkMarketingWriteGate: vi.fn(() => ({ allowed: true, mode: 'live' })) }))

import type { AdsManagerAdLine } from '@nexus/shared/ads-manager'
import { rebuildEbayListingEconomics, storedLimit } from '../ads-core/ebay-margin.js'
import { openTax } from '../ads-core/market-tax.js'
import { listControlChanges } from '../advertising/ads-control-changes.service.js'
import { managerLines } from '../advertising/manager/lines.service.js'
import { overviewGaps } from '../advertising/overview/gaps.js'
import { asksOf } from '../advertising/today/asks.js'
import { buildListingPlan } from './ebay-ads-builder.service.js'
import { diffOps } from './ebay-ads-csv.service.js'
import { ebayCampaignDetail } from './ebay-ads-read.service.js'
import { overAfter } from './ebay-take-back.js'
import { followTaxRates } from '../advertising/tax-switch.service.js'
import { moveTaxRates } from '../ads-core/tax-rate-moves.js'
import { decideProposals, evaluateEbayAdsRules, rollbackProposal, stepForTax, type RuleAction, type RuleTrigger } from './ebay-ads-automation.service.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

/** In a business, as on the live site: the same with business profiles on and off. */
aroundAll((run) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, run))

const db = () => database.client as any
const row = (itemId = 'lamp', marketplace = 'IT') => db().ebayListingEconomics.findFirst({ where: { itemId, marketplace } })
const limits = async (itemId?: string, marketplace?: string) => { const r = await row(itemId, marketplace); return [r.breakEvenAdRatePct, r.breakEvenTodayPct, r.breakEvenWithoutTaxPct].map((x: unknown) => (x == null ? null : Number(x))) }
/** Price 122.00 with 22 % tax inside, cost 40.00, eBay's fees 14.38 (estimated): 55.43 % of the price seems left, 37.39 % is. */
const [TODAY, WITHOUT] = [55.43, 37.39]
const switchTo = (on: boolean) => db().marketingAutomationState.updateMany({ where: { channel: 'EBAY' }, data: { taxOutAt: on ? new Date() : null, taxOutBy: on ? 'user:test' : null, taxOutMarkets: on ? ['IT'] : [], taxOutRates: on ? { IT: { pct: 22 } } : {} } }).then(() => rebuildEbayListingEconomics())

beforeAll(async () => {
  database = await formulaDatabase()
  await db().marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'eBay IT', region: 'EU', currency: 'EUR', language: 'it', marketplaceId: 'EBAY_IT', vatRate: '22.00', taxInclusive: true } })
  await db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTO' } })
  await db().product.create({ data: { id: 'p', sku: 'LAMP', name: 'lamp', basePrice: 122, costPrice: '40.00' } })
  for (const marketplace of ['IT', 'FR']) await db().ebayListingIndex.create({ data: { marketplace, itemId: 'lamp', title: 'lamp', price: '122.00', currency: 'EUR', quantity: 5, productIds: ['p'] } })
  await db().ebayListingIndex.create({ data: { marketplace: 'IT', itemId: 'costless', title: 'costless', price: '122.00', currency: 'EUR' } })
  const account = await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, accountLabel: 'Test', externalAccountId: 'TEST' } })
  await db().ebayCampaign.create({ data: { id: 'c', channelConnectionId: account.id, marketplace: 'EBAY_IT', externalCampaignId: 'E1', name: 'c', fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', status: 'RUNNING', startDate: new Date() } })
}, 60_000)
afterAll(() => database?.close())
beforeEach(async () => {
  for (const f of Object.values(api)) f.mockClear()
  await db().ebayAd.deleteMany({}); await db().ebayAdsProposal.deleteMany({}); await db().ebayAdsRule.deleteMany({}); await db().ebayAdsDailyPerformance.deleteMany({})
  await db().vatRate.deleteMany({}); await db().advertisingActionLog.deleteMany({}); await switchTo(false)
})

describe('the rebuild', () => {
  it('off: the number of today in force, the one without tax beside it', async () => {
    expect(await limits()).toEqual([TODAY, TODAY, WITHOUT])
    expect(storedLimit(await row(), null)).toEqual({ pct: TODAY, todayPct: TODAY, tax: { withTax: TODAY, withoutTax: WITHOUT, held: 'off' } })
  })
  it('on: the one without tax in force, also in the margin; off again: as before', async () => {
    const before = await row()
    await switchTo(true)
    expect(await limits()).toEqual([WITHOUT, TODAY, WITHOUT])
    expect(await row()).toMatchObject({ contributionMarginCents: 4_562, dataStatus: 'ESTIMATED' })
    expect(storedLimit(await row(), null).tax).toEqual({ withTax: TODAY, withoutTax: WITHOUT, held: null })
    await switchTo(false)
    expect({ ...await row(), computedAt: null }).toEqual({ ...before, computedAt: null })
  })
  it('a market without a tax rate keeps the number of today, and a listing without a cost has none', async () => {
    await switchTo(true)
    expect(await limits('lamp', 'FR')).toEqual([TODAY, TODAY, null])
    expect(await limits('costless')).toEqual([null, null, null])
  })
  it('🔴 on, but the press left Italy out: the number of today, and the page says that it waits for a yes', async () => {
    await switchTo(true); await db().marketingAutomationState.updateMany({ where: { channel: 'EBAY' }, data: { taxOutMarkets: ['DE'] } }); await rebuildEbayListingEconomics()
    expect(await limits()).toEqual([TODAY, TODAY, WITHOUT]); expect(storedLimit(await row(), await openTax('EBAY')).tax).toEqual({ withTax: TODAY, withoutTax: WITHOUT, held: 'waits' })
  })
  it('an engine takes one number from a row that no run has written yet: the one of today', () => {
    expect(storedLimit({ breakEvenAdRatePct: '55.43', breakEvenTodayPct: null, breakEvenWithoutTaxPct: null }, null)).toEqual({ pct: 55.43, todayPct: 55.43, tax: undefined })
    expect(storedLimit(undefined, null)).toEqual({ pct: null, todayPct: null, tax: undefined })
  })
})

describe('the hours after the migration: the two columns are there, and no run has written them yet', () => {
  /** Everything that shows the limit of a listing: the campaign, the maker, the file, the list of the Ad Manager, the Overview, a question. */
  const pages = async () => {
    const campaign = await ebayCampaignDetail('c', {}), plan = await buildListingPlan({ marketplace: 'EBAY_IT', strategy: 'CPS' }), file = await diffOps([{ row: 1, kind: 'AD_RATE', campaignExternalId: 'E1', listingId: 'lamp', ratePct: 50 }]), may = { adSpend: true, revenue: true, margins: true }
    const list = await managerLines({ level: 'ads', from: '2026-01-01', to: '2026-01-31', page: 1, size: 25, sort: 'spend', dir: 'desc', sets: [], filters: { ranges: {} } } as never, may), asks = await asksOf({ from: 'ebay', view: 'waiting' }, null), gaps = await overviewGaps({}, may)
    const x = campaign!.ads[0]!, y = plan.listings.find((l) => l.itemId === 'lamp')!, l = (list.lines as AdsManagerAdLine[]).find((a) => a.shopItem === 'lamp' || a.name === 'lamp')!, q = asks.items[0]!
    return { campaign: [x.breakEvenAdRatePct, x.breakEvenTax], maker: [y.breakEvenPct, y.breakEvenTax], file: [file[0]!.earnsPct, file[0]!.earnsPctTax], list: [l.losesOverPct, l.losesOverTax], overview: [gaps.rates!.highest!.earnsPct, gaps.rates!.highest!.earnsTax], question: [q.leavesPct, q.leavesTax] }
  }
  beforeEach(async () => {
    await db().ebayAd.create({ data: { campaignId: 'c', marketplace: 'EBAY_IT', listingId: 'lamp', status: 'ACTIVE', bidPercentage: '20.0' } })
    await db().ebayAdsProposal.create({ data: { kind: 'adjust_ad_rate', proposedKey: 'q1', status: 'PENDING', entityRef: { campaignId: 'c', listingId: 'lamp', marketplace: 'EBAY_IT' }, proposedAction: { from: '20%', to: '18%' }, reasoning: {} } })
  })
  const unwritten = () => db().ebayListingEconomics.updateMany({ data: { breakEvenTodayPct: null, breakEvenWithoutTaxPct: null } })
  it('🔴 no page says that the tax is not known: each counts the other number from the row, the same as after the run', async () => {
    const both = [TODAY, { withTax: TODAY, withoutTax: WITHOUT, held: 'off' }], written = await pages()
    expect(written).toEqual({ campaign: both, maker: both, file: both, list: both, overview: both, question: both })
    await unwritten()
    expect(await pages()).toEqual(written)
  })
  it('🔴 a start rate never goes up because nobody knows the tax: the plain one, or less when the limit of today gives less', async () => {
    const start = async (goalFactor: number, fallbackRatePct: number) => (await buildListingPlan({ marketplace: 'EBAY_IT', strategy: 'CPS', goalFactor, fallbackRatePct, listingIds: ['lamp', 'costless'] })).listings.sort((a, b) => b.itemId.localeCompare(a.itemId)).map((l) => [l.computedRatePct, l.rateSource])
    expect(await start(0.7, 12)).toEqual([[26.2, 'break-even without the tax 37.39% × 0.7'], [12, 'default (no cost data)']])
    await db().marketplace.updateMany({ where: { channel: 'EBAY' }, data: { vatRate: null } }); await rebuildEbayListingEconomics()
    try {
      expect(await start(0.7, 12)).toEqual([[12, 'default (the tax of the market is not known)'], [12, 'default (no cost data)']])
      // 55.43 × 0.1 = 5.5: the plain 12 would be more than the page offered before.
      expect(await start(0.1, 12)).toEqual([[5.5, 'break-even with the tax in it 55.43% × 0.1, lower than the default (the tax of the market is not known)'], [12, 'default (no cost data)']])
    } finally { await db().marketplace.updateMany({ where: { channel: 'EBAY' }, data: { vatRate: '22.00' } }) }
  })
  it('where nobody knows the tax there is one number, before the run and after it', async () => {
    await db().marketplace.updateMany({ where: { channel: 'EBAY' }, data: { vatRate: null } }); await rebuildEbayListingEconomics()
    const one = [TODAY, undefined], none = { campaign: one, maker: one, file: one, list: one, overview: one, question: one }
    expect(await pages()).toEqual(none); await unwritten(); expect(await pages()).toEqual(none)
    await db().marketplace.updateMany({ where: { channel: 'EBAY' }, data: { vatRate: '22.00' } })
  })
})

const always: RuleTrigger = { scope: 'CPS_AD', all: [{ metric: 'impressions', windowDays: 7, op: 'gte', threshold: 0 }] }
async function rule(trigger: RuleTrigger, action: RuleAction) {
  await db().ebayAdsRule.deleteMany({}); await db().ebayAdsProposal.deleteMany({})
  await db().ebayAdsRule.create({ data: { name: 'r', enabled: true, mode: 'AUTOPILOT', trigger, action, cooldownHours: 24 } })
}
/** One more look, the rule's own rest passed. */
async function look(): Promise<number | null> {
  await db().ebayAdsRule.updateMany({ data: { cooldownUntil: null } }); await db().ebayAdsProposal.updateMany({ data: { decidedAt: new Date(0) } })
  await evaluateEbayAdsRules()
  const ad = await db().ebayAd.findFirst({ where: { listingId: 'lamp' } })
  return ad ? Number(ad.bidPercentage) : null
}
const adAt = (ratePct: number) => db().ebayAd.create({ data: { campaignId: 'c', marketplace: 'EBAY_IT', listingId: 'lamp', status: 'ACTIVE', bidPercentage: ratePct.toFixed(1) } })
const toLimit: RuleAction = { type: 'set_rate_to_breakeven_factor', factor: 0.8, minRatePct: 2 }

describe('the rules', () => {
  it('off: one step, as it always was', async () => {
    await adAt(70); await rule(always, toLimit)
    expect(await look()).toBe(44.3)
  })
  it('on: a quarter at a time, through the guard while it is still over the limit, until it is there', async () => {
    await switchTo(true); await adAt(60)
    await rule(always, toLimit)
    // With the tax in it the same rule sets 44.3 at once: that part of the fall is not held back.
    expect(await look()).toBe(44.3)
    expect(await look()).toBe(33.3)
    expect((await db().ebayAdsProposal.findFirst({})).reasoning).toMatchObject({ breakEven: WITHOUT, clampNote: expect.stringContaining('on its way to 29.9%, at most a quarter at a time') })
    expect(await look()).toBe(29.9)
    expect(await look()).toBe(29.9)
    expect(api.bulkUpdateAdsBidApi).toHaveBeenCalledTimes(3)
  })
  it('on: a rule that raises a rate never brings it over the lower limit', async () => {
    await switchTo(true); await adAt(30)
    await rule(always, { type: 'adjust_ad_rate', deltaPct: 20 })
    expect(await look()).toBe(36)
    expect(await look()).toBeLessThanOrEqual(WITHOUT)
  })
  it('a rule that fires only because the limit fell: down a quarter at a time, and never up', async () => {
    const over = (multiplier: number): RuleTrigger => ({ scope: 'CPS_AD', all: [{ metric: 'acos_pct', windowDays: 14, op: 'gt', benchmark: 'break_even', multiplier }] })
    const cost = async (adFeesCents: number) => { await db().ebayAdsDailyPerformance.deleteMany({}); await db().ebayAdsDailyPerformance.create({ data: { marketplace: 'IT', fundingModel: 'COST_PER_SALE', entityType: 'LISTING', entityId: 'lamp', date: new Date(new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)), adFeesCents, salesCents: 10_000 } }) }
    await switchTo(true); await adAt(52); await cost(5_200)
    // Under the limit of today, so today it stands still; 60 % of the new limit is 22.4.
    await rule(over(1), { ...toLimit, factor: 0.6 })
    expect(await look()).toBe(39)
    // 22 % is over half of the new limit and under half of the one of today; 80 % of the new limit would be 29.9.
    await db().ebayAd.updateMany({ data: { bidPercentage: '22.0' } }); await cost(2_200)
    await rule(over(0.5), toLimit)
    expect(await look()).toBe(22)
    expect(api.bulkUpdateAdsBidApi).toHaveBeenCalledTimes(1)
  })
  it('taking ads out: judged by the number of today, on and off', async () => {
    const over: RuleTrigger = { scope: 'CPS_AD', all: [{ metric: 'acos_pct', windowDays: 14, op: 'gt', benchmark: 'break_even' }] }
    const spent = (adFeesCents: number) => db().ebayAdsDailyPerformance.create({ data: { marketplace: 'IT', fundingModel: 'COST_PER_SALE', entityType: 'LISTING', entityId: 'lamp', date: new Date(new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)), adFeesCents, salesCents: 10_000 } })
    await switchTo(true); await adAt(45); await rule(over, { type: 'pause_ad' })
    // 45 % is over what is left without the tax, and under the number of today.
    await spent(4_500)
    expect(await look()).toBe(45)
    expect(api.bulkDeleteAdsApi).not.toHaveBeenCalled()
    await db().ebayAdsDailyPerformance.deleteMany({}); await spent(6_000)
    expect(await look()).toBeNull()
  })
  it('a step of the search for a rate, approved by a person: under the limit, a quarter at a time', async () => {
    await switchTo(true); await adAt(52)
    const proposal = await db().ebayAdsProposal.create({ data: { kind: 'rate_discovery_step', proposedKey: 'discovery:c', status: 'PENDING', entityRef: { campaignId: 'c' }, proposedAction: { targetPct: 54 }, reasoning: {} } })
    expect((await decideProposals('user:test', [proposal.id], 'approve'))[0]).toMatchObject({ ok: true })
    expect(api.bulkUpdateAdsBidApi.mock.calls[0]![2]).toEqual([{ listingId: 'lamp', bidPercentage: '39.0' }])
  })
})

describe('a person sets another tax rate for the country, on the Tax tab of Insights', () => {
  const day = (n: number) => new Date(new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10))
  const setRate = (ratePercent: number, from = -1) => db().vatRate.create({ data: { country: 'IT', area: '', ratePercent, fromDay: day(from), setBy: 'ann' } })
  const lines = async () => (await db().advertisingActionLog.findMany({ orderBy: { createdAt: 'asc' } })).map((l: any) => [l.userId, l.actionType, l.entityId, l.payloadBefore.pct, l.payloadAfter.pct])
  const counted = async () => (await db().marketingAutomationState.findFirst({})).taxOutRates
  it('🔴 the limits follow, with one line that says who and why; and nothing moves before that line is written', async () => {
    await switchTo(true); await setRate(25)
    expect((await openTax('EBAY')).rate('IT')).toBe(0.22)
    expect(await followTaxRates()).toBe(1)
    // 122.00 with 25 % inside: 24.40 is tax.
    expect(await limits()).toEqual([35.43, TODAY, 35.43]); expect(await lines()).toEqual([['user:ann', 'tax_rate_moved', 'EBAY', 22, 25]]); expect(await counted()).toEqual({ IT: { pct: 25, was: 22 } })
    expect((await listControlChanges()).rows[0]).toMatchObject({ kind: 'tax-out', what: 'What a sale leaves for ads: eBay Italy, its tax rate changed', from: '22% tax', to: '25% tax' })
    expect(await followTaxRates()).toBe(0); expect(await lines()).toHaveLength(1)
  })
  it('🔴 the rate moved, but the limits could not be written then: the next look writes them, once, and an ended listing asks for nothing', async () => {
    await db().ebayListingIndex.create({ data: { marketplace: 'IT', itemId: 'ended', title: 'ended', price: '122.00', currency: 'EUR', productIds: ['p'] } }); await switchTo(true)
    await db().ebayListingIndex.updateMany({ where: { itemId: 'ended' }, data: { endedAt: new Date() } })
    try {
      await setRate(25); expect(await moveTaxRates('EBAY')).toHaveLength(1); expect(await limits()).toEqual([WITHOUT, TODAY, WITHOUT])
      expect(await followTaxRates()).toBe(0); expect(await limits()).toEqual([35.43, TODAY, 35.43]); expect(await lines()).toHaveLength(1)
      const { computedAt } = await row(); expect(await followTaxRates()).toBe(0); expect((await row()).computedAt).toEqual(computedAt)
    } finally { await db().ebayListingEconomics.deleteMany({ where: { itemId: 'ended' } }); await db().ebayListingIndex.deleteMany({ where: { itemId: 'ended' } }) }
  })
  it('the nightly run takes it over too', async () => {
    await switchTo(true); await setRate(25); await rebuildEbayListingEconomics()
    expect(await limits()).toEqual([35.43, TODAY, 35.43]); expect(await lines()).toHaveLength(1)
  })
  it('one that begins later waits for its day; the switch off: no line, and the number of today stays', async () => {
    await switchTo(true); await setRate(25, 3); expect(await followTaxRates()).toBe(0); expect(await limits()).toEqual([WITHOUT, TODAY, WITHOUT])
    await switchTo(false); await setRate(10); expect(await followTaxRates()).toBe(0)
    await rebuildEbayListingEconomics(); expect((await limits())[0]).toBe(TODAY); expect(await lines()).toEqual([])
  })
  it('🔴 a rate that is taken away lifts no limit: the one of before goes on counting', async () => {
    await db().marketplace.updateMany({ where: { code: 'IT' }, data: { vatRate: null } })
    try {
      await setRate(22); await switchTo(true); await db().vatRate.deleteMany({})
      expect(await followTaxRates()).toBe(0); await rebuildEbayListingEconomics(); expect(await limits()).toEqual([WITHOUT, TODAY, WITHOUT]); expect(await lines()).toEqual([])
    } finally { await db().marketplace.updateMany({ where: { code: 'IT' }, data: { vatRate: '22.00' } }) }
  })
  it('🔴 a lower tax rate lifts the limit: a rule brings its rate up a quarter at a time, through its own rest, until it is there', async () => {
    await switchTo(true); await adAt(29.9); await rule(always, toLimit)
    expect(await look()).toBe(29.9)
    // Without any tax the limit is the one of today: this rule would set 44.3 in one look.
    await setRate(0); await followTaxRates(); expect((await limits())[0]).toBe(TODAY)
    expect(await look()).toBe(37.3)
    expect((await db().ebayAdsProposal.findFirst({})).reasoning).toMatchObject({ clampNote: expect.stringContaining('on its way to 44.3%, at most a quarter at a time') })
    expect([await look(), await look()]).toEqual([44.3, 44.3]); expect(api.bulkUpdateAdsBidApi).toHaveBeenCalledTimes(2)
  })
  it('🔴 two changes before a rule has looked, 22 % → 1 % → 0 %: still a quarter at a time', async () => {
    await switchTo(true); await adAt(29.9); await rule(always, toLimit)
    await setRate(1, -2); await followTaxRates(); await setRate(0); await followTaxRates()
    expect(await counted()).toEqual({ IT: { pct: 0, was: 22 } }); expect([await look(), await look()]).toEqual([37.3, 44.3])
  })
  it('a higher one goes down in steps as before; a new ad goes at once to what the rule set before the change', async () => {
    await switchTo(true); await setRate(0); await followTaxRates(); await adAt(5); await rule(always, toLimit)
    expect([await look(), await look(), await look()]).toEqual([29.9, 37.3, 44.3])
    await db().vatRate.deleteMany({}); await setRate(40); await followTaxRates()
    const { be, first } = { be: (await limits())[0]!, first: await look() }; expect(be).toBeCloseTo(26.86, 1); expect(first).toBe(33.3); expect(await look()).toBe(25); expect(await look()).toBe(Math.round(be * 0.8 * 10) / 10)
  })
  it('a step of the search for a rate goes up a quarter at a time too', async () => {
    await switchTo(true); await adAt(37.3); await setRate(0); await followTaxRates()
    const proposal = await db().ebayAdsProposal.create({ data: { kind: 'rate_discovery_step', proposedKey: 'discovery:c', status: 'PENDING', entityRef: { campaignId: 'c' }, proposedAction: { targetPct: 54 }, reasoning: {} } })
    expect((await decideProposals('user:test', [proposal.id], 'approve'))[0]).toMatchObject({ ok: true }); expect(api.bulkUpdateAdsBidApi.mock.calls[0]![2]).toEqual([{ listingId: 'lamp', bidPercentage: '46.6' }])
  })
})

describe('stepForTax', () => {
  it('never over what the rule sets with the tax counted in, never under its goal, and not more than a quarter for the tax', () => {
    let s = 26, held = 0
    const r = () => { s = (s * 16_807) % 2_147_483_647; return s / 2_147_483_647 }, rate = () => Math.max(2, Math.round(r() * 700) / 10)
    for (let i = 0; i < 50_000; i++) {
      const now = rate(), withTax = rate(), next = Math.max(2, Math.round(withTax * (0.4 + 0.6 * r()) * 10) / 10), to = stepForTax(now, next, withTax)
      if (to > withTax || to < next || (to < withTax && to < now * 0.75 - 1e-9)) throw new Error(JSON.stringify({ now, withTax, next, to }))
      if (to !== next) held++
    }
    expect(held).toBeGreaterThan(5_000)
  })
  it('up, after a lower tax rate: at once to what the rule set before, then at most a quarter; without a change at once', () => {
    expect([stepForTax(29.9, 44.3, 44.3, 29.9), stepForTax(37.3, 44.3, 44.3, 29.9), stepForTax(5, 44.3, 44.3, 29.9)]).toEqual([37.3, 44.3, 29.9])
    expect([stepForTax(5, 44.3, 44.3), stepForTax(null, 44.3, 44.3, 29.9), stepForTax(50, 44.3, 44.3, 29.9)]).toEqual([44.3, 44.3, 44.3])
  })
  it('a goal over what stands without the change never lifts the rate', () => { expect(stepForTax(22, 29.9, 22)).toBe(22) })
  it('a rate of now that nobody knows, or a row with one number: the goal at once', () => {
    expect(stepForTax(null, 20, 40)).toBe(20)
    expect(stepForTax(50, 20, null)).toBe(20)
  })
})

describe('"Take back" while the switch is on', () => {
  /** A rule asked to bring the rate down, a person said yes. */
  const yes = async (was: number, set: number) => {
    await db().ebayAd.create({ data: { campaignId: 'c', marketplace: 'EBAY_IT', listingId: 'lamp', status: 'ACTIVE', bidPercentage: set.toFixed(1) } })
    return db().ebayAdsProposal.create({ data: { kind: 'adjust_ad_rate', proposedKey: `back-${was}`, entityRef: { campaignId: 'c', listingId: 'lamp', marketplace: 'EBAY_IT' }, proposedAction: { from: `${was}%`, to: `${set}%`, inverse: { type: 'set_rate', ratePct: was } }, reasoning: {}, status: 'APPLIED', decidedAt: new Date(), appliedResult: { detail: 'done', did: { rates: { lamp: { was, set } } } } } })
  }
  const rate = async () => Number((await db().ebayAd.findFirst({ where: { listingId: 'lamp' } })).bidPercentage)
  it('🔴 a rate that is over the lower limit goes back all the same, and it is said before', async () => {
    const q = await yes(40, 30); await switchTo(true)
    expect(await overAfter(q)).toEqual({ over: 1, of: 1, ratePct: 40, breakEvenAdRatePct: WITHOUT, breakEvenTax: { withTax: TODAY, withoutTax: WITHOUT, held: null } })
    expect(await rollbackProposal('ann', q.id)).toBe('rate restored to 40%'); expect(await rate()).toBe(40)
    expect(api.bulkUpdateAdsBidApi).toHaveBeenCalledWith('test', 'E1', [{ listingId: 'lamp', bidPercentage: '40.0' }])
  })
  it('under the limit, with nothing to put back, or without a known cost there is nothing to say', async () => {
    const q = await yes(40, 30); expect(await overAfter(q)).toBeNull()
    await switchTo(true); expect(await overAfter({ ...q, appliedResult: { did: { rates: { lamp: { was: 35, set: 30 } } } } })).toBeNull(); expect(await overAfter({ ...q, appliedResult: { did: { rates: { lamp: { was: null, set: 30 } } } } })).toBeNull(); expect(await overAfter({ ...q, appliedResult: { did: { rates: { costless: { was: 90, set: 30 } } } } })).toBeNull()
  })
  it('an ad that comes back with its old rate, and several rates at once: the one that is most over', async () => {
    const q = await yes(40, 30); await switchTo(true)
    expect(await overAfter({ ...q, appliedResult: { did: { stopped: { lamp: 50 } } } })).toMatchObject({ over: 1, of: 1, ratePct: 50 })
    expect(await overAfter({ ...q, appliedResult: { did: { rates: { lamp: { was: 38, set: 30 }, costless: { was: 60, set: 30 }, other: { was: 20, set: 10 } } } } })).toMatchObject({ over: 1, of: 3, ratePct: 38 })
  })
})
