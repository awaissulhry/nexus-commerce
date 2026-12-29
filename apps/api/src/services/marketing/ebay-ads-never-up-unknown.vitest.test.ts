/**
 * What a rule on Auto may do with a rate when nobody knows what a sale of the listing leaves, and when a limit rises because its cost is
 * counted in other money now (PGlite, production schema; eBay's Marketing API is a recorder, nothing leaves the test).
 *
 *   cost 0     the product costs 0. Until 29 December 2026 that counted as a limit of 88 %. Now it is "not known": a rule lowers the rate as
 *              before, and never raises it, before the first rebuild after the release and after it
 *   no rate    a listing in a money without any rate: the same, and the limit of before stays
 *   no cost    a cost nobody ever typed: a rule leaves the rate alone, as ever
 *   other      a listing in pounds whose limit is higher now: up by at most a quarter in one look, down as always
 *   person     a person still sets what they want
 * All products, prices and rates are made up.
 */
import { afterAll, aroundAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
const api = vi.hoisted(() => ({ bulkUpdateAdsBidApi: vi.fn(async (_token: string, _campaign: string, items: Array<{ listingId: string; bidPercentage: string }>) => items.map((i) => ({ key: i.listingId, ok: true }))) }))
vi.mock('./ebay-ads-api.service.js', async (original) => ({ ...await original<object>(), getEbayAdsAuthFor: vi.fn(async () => ({ token: 'test' })), ...api }))
vi.mock('./marketing-write-gate.js', async (original) => ({ ...await original<object>(), checkMarketingWriteGate: vi.fn(() => ({ allowed: true, mode: 'live' })) }))
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { rebuildEbayListingEconomics } from '../ads-core/ebay-margin.js'
import { evaluateEbayAdsRules, type RuleAction, type RuleTrigger } from './ebay-ads-automation.service.js'
import { setAdRates } from './ebay-ads-write.service.js'

aroundAll((run) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, run))
const db = () => database.client as any
const SITE: Record<string, string> = { IT: 'EBAY_IT', UK: 'EBAY_GB', CZ: 'EBAY_CZ' }
/** As the release before stored it: a cost of 0 leaves 88 %, and a cost in euro stood there as if it were pounds or koruna. */
const OLD = {
  free: { marketplace: 'IT', price: '122.00', currency: 'EUR', costPrice: '0.00', row: { priceCents: 12_200, cogsCents: 0, ebayFeesCents: 1_438, breakEvenAdRatePct: '88.21' } },
  untyped: { marketplace: 'IT', price: '122.00', currency: 'EUR', costPrice: null, row: { priceCents: 12_200, cogsCents: null, ebayFeesCents: 1_438, breakEvenAdRatePct: null } },
  koruna: { marketplace: 'CZ', price: '3000.00', currency: 'CZK', costPrice: '40.00', row: { priceCents: 300_000, cogsCents: 4_000, ebayFeesCents: 34_535, breakEvenAdRatePct: '87.16' } },
  // £50, cost €40: 7.8 % seemed left, 19.9 % is.
  pounds: { marketplace: 'UK', price: '50.00', currency: 'GBP', costPrice: '40.00', row: { priceCents: 5_000, cogsCents: 4_000, ebayFeesCents: 610, breakEvenAdRatePct: '7.80' } },
} as const
type Item = keyof typeof OLD
const always: RuleTrigger = { scope: 'CPS_AD', all: [{ metric: 'impressions', windowDays: 7, op: 'gte', threshold: 0 }] }
const RULES: Record<string, RuleAction> = { toLimit: { type: 'set_rate_to_breakeven_factor', factor: 0.8, minRatePct: 2 }, up: { type: 'adjust_ad_rate', deltaPct: 20 }, down: { type: 'adjust_ad_rate', deltaPct: -10 } }
/** One listing with its ad at a rate, its row as before the release, and one rule on Auto. */
async function given(item: Item, ratePct: number, rule: string) {
  const o = OLD[item], id = SITE[o.marketplace]!
  await db().product.create({ data: { id: item, sku: item, name: item, basePrice: 100, costPrice: o.costPrice } })
  await db().ebayListingIndex.create({ data: { marketplace: o.marketplace, itemId: item, title: item, price: o.price, currency: o.currency, quantity: 5, productIds: [item] } })
  await db().ebayListingEconomics.create({ data: { marketplace: o.marketplace, itemId: item, productId: item, currency: o.currency, dataStatus: o.row.breakEvenAdRatePct ? 'ESTIMATED' : 'MISSING_COGS', shippingCostCents: 0, ...o.row } })
  await db().ebayAd.create({ data: { campaignId: id, marketplace: id, listingId: item, status: 'ACTIVE', bidPercentage: ratePct.toFixed(1) } })
  await db().ebayAdsRule.create({ data: { name: 'r', enabled: true, mode: 'AUTOPILOT', trigger: always, action: RULES[rule], cooldownHours: 24 } })
}
const rate = async (item: Item) => Number((await db().ebayAd.findFirst({ where: { listingId: item } })).bidPercentage)
/** One more look of the rule, its own rest passed. */
async function look(item: Item) {
  await db().ebayAdsRule.updateMany({ data: { cooldownUntil: null } }); await db().ebayAdsProposal.updateMany({ data: { decidedAt: new Date(0) } })
  expect((await evaluateEbayAdsRules()).errors).toEqual([]); return rate(item)
}
const row = (item: Item) => db().ebayListingEconomics.findFirst({ where: { itemId: item } })

beforeAll(async () => {
  database = await formulaDatabase()
  for (const [code, currency] of [['IT', 'EUR'], ['UK', 'GBP'], ['CZ', 'CZK']]) await db().marketplace.create({ data: { channel: 'EBAY', code, name: code, region: 'EU', currency, language: 'en' } })
  await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'GBP', rate: '0.85', asOf: new Date(Date.now() - 2 * 86_400_000) } })
  await db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTO' } })
  const account = await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, accountLabel: 'Test', externalAccountId: 'TEST' } })
  for (const id of Object.values(SITE)) await db().ebayCampaign.create({ data: { id, channelConnectionId: account.id, marketplace: id, externalCampaignId: `E-${id}`, name: id, fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', status: 'RUNNING', startDate: new Date() } })
}, 120_000)
afterAll(() => database?.close())
beforeEach(async () => {
  api.bulkUpdateAdsBidApi.mockClear()
  for (const table of ['ebayAdsRuleExecution', 'ebayAdsProposal', 'ebayAdsRule', 'ebayAd', 'ebayListingEconomics', 'ebayListingIndex', 'product']) await db()[table].deleteMany({})
})

describe.each(['free', 'koruna'] as const)('🔴 a limit that nobody knows any more (%s): a rule on Auto', (item) => {
  it.each(['toLimit', 'up'])('never raises the rate (%s): not in the hours before the first rebuild, and not after it', async (rule) => {
    await given(item, 10, rule); expect(await look(item)).toBe(10)
    await rebuildEbayListingEconomics(); const kept = (await row(item)).breakEvenAdRatePct; expect(kept === null ? null : Number(kept)).toBe(item === 'free' ? null : 87.16)
    expect([await look(item), await look(item)]).toEqual([10, 10]); expect(api.bulkUpdateAdsBidApi).not.toHaveBeenCalled()
  })
  it('lowers it as before the release', async () => {
    await given(item, 10, 'down'); expect(await look(item)).toBe(9); await rebuildEbayListingEconomics(); expect([await look(item), await look(item)]).toEqual([8.1, 7.3])
  })
  it('brings a rate that is far too high under the limit of before', async () => {
    await given(item, 95, 'toLimit'); await rebuildEbayListingEconomics(); const first = await look(item); expect(first).toBeGreaterThan(69); expect(first).toBeLessThan(71.5); expect(await look(item)).toBe(first)
  })
  it('a person still sets what they want', async () => {
    await given(item, 10, 'toLimit'); await rebuildEbayListingEconomics(); const out = await setAdRates({ actorUserId: 'ann' }, SITE[OLD[item].marketplace]!, [{ listingId: item, ratePct: 30 }])
    expect(out.results[0]).toMatchObject({ ok: true, warning: expect.stringContaining('margin not verified') }); expect(await rate(item)).toBe(30); expect(await look(item)).toBe(30)
  })
})
it('a cost that nobody ever typed: a rule leaves the rate alone, as ever', async () => {
  for (const rule of ['toLimit', 'up', 'down']) { await db().ebayAdsRule.deleteMany({}); await db().ebayAd.deleteMany({}); await db().ebayListingEconomics.deleteMany({}); await db().ebayListingIndex.deleteMany({}); await db().product.deleteMany({}); await given('untyped', 10, rule); expect(await look('untyped')).toBe(10); await rebuildEbayListingEconomics(); expect(await look('untyped')).toBe(10) }
})
describe('a listing in pounds, whose limit is higher now', () => {
  it('🔴 a rule on Auto brings the rate up by at most a quarter in one look', async () => {
    await given('pounds', 6.2, 'toLimit'); expect(await look('pounds')).toBe(6.2)
    await rebuildEbayListingEconomics(); expect(Number((await row('pounds')).breakEvenAdRatePct)).toBe(19.9)
    expect([await look('pounds'), await look('pounds'), await look('pounds'), await look('pounds'), await look('pounds'), await look('pounds')]).toEqual([7.7, 9.6, 12, 15, 15.9, 15.9])
  })
  it('a rate under what the rule left before the release goes there at once, as it always did', async () => { await given('pounds', 2, 'toLimit'); await rebuildEbayListingEconomics(); expect([await look('pounds'), await look('pounds')]).toEqual([6.2, 7.7]) })
  it('down as always, in one step', async () => { await given('pounds', 60, 'toLimit'); await rebuildEbayListingEconomics(); expect(await look('pounds')).toBe(15.9) })
})
