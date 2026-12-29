/**
 * The switches that take the sales tax out of what a sale leaves for ads: real requests on PostgreSQL (PGlite, production schema).
 *
 *   rights   reading: ads.view, without the money of whoever may not see it; pressing: ads.automation.manage and the money that stands
 *            there; "off" also needs the right to raise, and the answer names who has it
 *   press    only for what the person saw: without it, or when something changed since, nothing is switched and the look comes back
 *   says     which market keeps the number of today although it is on, and why
 *   off      lets ads cost more: list, tick and right; in true words: Amazon climbs in steps, eBay rates stay down but for a rule that lifts
 *   rates    a market whose money has no exchange rate, or an old one, is named with what counts meanwhile; else there is no such field
 *   log      each press once, with who and when; a second press of the same writes nothing
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, aroundAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import type { AdsTaxLook, AdsTaxLookAnswer, AdsTaxPressed, AdsTaxSwitch } from '@nexus/shared/ads-tax-switch'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
const broken = vi.hoisted(() => ({ table: null as string | null }))
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => (property === broken.table ? { findMany: async () => { throw new Error('too slow') } } : Reflect.get(database.client, property)) }) }))
const flushed = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../services/advertising/ads-cache.js', async (original) => ({ ...await original<object>(), flushAdsCache: flushed }))

import { PROVEN_AD_SALES } from '../services/ads-core/market-tax.js'
import { rebuildEbayListingEconomics } from '../services/ads-core/ebay-margin.js'
import { listControlChanges } from '../services/advertising/ads-control-changes.service.js'
import { breakevenByProduct } from '../services/advertising/ads-target-acos.service.js'
import advertisingTaxSwitchRoutes from './advertising-tax-switch.routes.js'

/** In a business, as on the live site: the same with business profiles on and off. */
aroundAll((run) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, run))

const db = () => database.client as any
const proven = PROVEN_AD_SALES as Record<string, 'without_tax' | 'with_tax'>
const day = (ago: number) => new Date(new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10) + 'T00:00:00Z')
let app: FastifyInstance
let who: { isOwner: boolean; permissions: Set<string> }
const OWNER = { isOwner: true, permissions: new Set<string>() }
const read = async <T>(path: string) => (await app.inject({ url: `/api/advertising/automation/tax-out${path}` })).json() as T
const press = async (shop: string, body: object) => { const r = await app.inject({ method: 'POST', url: `/api/advertising/automation/tax-out/${shop}`, payload: body }); return { status: r.statusCode, body: r.json() as AdsTaxPressed & { error?: string; look?: AdsTaxLook } } }
const state = async (shop: string) => (await read<{ shops: AdsTaxSwitch[] }>('')).shops.find((s) => s.shop === shop)!
const answerOf = (shop: string, to = 'on') => read<AdsTaxLookAnswer>(`/${shop}/look?to=${to}`), look = async (shop: string, to = 'on') => (await answerOf(shop, to)).look
const turnOn = async (shop: string) => press(shop, { on: true, seen: (await look(shop)).seen })
const turnOff = async (shop: string) => press(shop, { on: false, seen: (await look(shop, 'off')).seen, understood: true })
const FULL = [FEATURES.adsView, FEATURES.adsAutomationManage, FIELDS.financialsMarginsView, FIELDS.financialsAdspendView, FEATURES.settingsSecurityManage]
const as = (...permissions: string[]) => { who = { isOwner: false, permissions: new Set(permissions) } }
const logs = () => db().advertisingActionLog.findMany({ where: { actionType: 'set_tax_out' }, orderBy: { createdAt: 'asc' } })

const mode = process.env.NEXUS_RBAC_MODE
beforeAll(async () => {
  process.env.NEXUS_RBAC_MODE = 'enforce'
  database = await formulaDatabase()
  app = Fastify()
  app.addHook('onRequest', async (request) => { Object.assign(request, { authUser: { id: 'ann' }, __rbacResolved: who }) })
  await app.register(advertisingTaxSwitchRoutes, { prefix: '/api' })
  // Ann holds all rights, Olga is the owner; Bob may not raise, Carl may but is not here any more.
  const person = async (id: string, displayName: string, key: string, permissions: string[], status = 'active') => {
    await db().userProfile.create({ data: { id, displayName, email: `${id}@example.test` } })
    const role = await db().role.create({ data: { key, name: key, permissions } }), membership = await db().workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: id, status } })
    await db().workspaceMemberRole.create({ data: { membershipId: membership.id, roleId: role.id } })
  }
  await person('ann', 'Ann Test', 'ALL', FULL); await person('olga', 'Olga Owner', 'OWNER', []); await person('bob', 'Bob', 'SOME', FULL.slice(0, 4)); await person('carl', 'Carl', 'GONE', FULL, 'revoked')
  const market = (channel: string, code: string, vatRate: number | null) => db().marketplace.create({ data: { channel, code, name: `${channel} ${code}`, region: 'EU', currency: 'EUR', language: 'it', vatRate, taxInclusive: vatRate != null } })
  await market('AMAZON', 'IT', 22); await market('AMAZON', 'DE', 19); await market('EBAY', 'IT', 22); await market('EBAY', 'FR', null)
  for (const m of ['IT', 'DE']) await db().amazonAdsConnection.create({ data: { profileId: `P-${m}`, marketplace: m, isActive: true, mode: 'sandbox' } })
  // 14 products in Italy, each keeping less than the one before; two in Germany.
  const product = async (id: string, cost: number, m: string) => {
    await db().product.create({ data: { id, sku: id.toUpperCase(), name: `Lamp ${id}`, basePrice: 122, costPrice: (cost / 100).toFixed(2) } })
    await db().productProfitDaily.create({ data: { productId: id, marketplace: m, date: day(4), unitsSold: 1, grossRevenueCents: 12_200, cogsCents: cost, referralFeesCents: 1_830, trueProfitCents: 12_200 - cost - 1_830, coverage: { hasCostPrice: true } } })
    await db().adProductAd.create({ data: { adGroupId: `g-${m}`, productId: id, asin: `A-${id}` } })
  }
  for (const m of ['IT', 'DE']) { await db().campaign.create({ data: { id: `c-${m}`, name: m, type: 'SP', status: 'ENABLED', dailyBudget: '5.00', startDate: day(60), marketplace: m, externalCampaignId: `X-${m}` } }); await db().adGroup.create({ data: { id: `g-${m}`, campaignId: `c-${m}`, name: m, defaultBidCents: 30 } }) }
  for (let n = 1; n <= 14; n++) await product(`p${String(n).padStart(2, '0')}`, 3_000 + n * 450, 'IT')
  await product('d1', 4_000, 'DE'); await product('d2', 5_000, 'DE')
  // eBay: a listing at 60 %, one at 45 %, one at 20 %; the number of today is 55.4 %, 37.4 % is left without the tax. France has no tax rate.
  const account = await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, accountLabel: 'Test', externalAccountId: 'TEST' } })
  for (const m of ['IT', 'FR']) await db().ebayCampaign.create({ data: { id: `e-${m}`, channelConnectionId: account.id, marketplace: `EBAY_${m}`, externalCampaignId: `E-${m}`, name: `eBay ${m}`, fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', status: 'RUNNING', startDate: new Date() } })
  await db().product.create({ data: { id: 'e', sku: 'E', name: 'e', basePrice: 122, costPrice: '40.00' } })
  for (const [item, m, rate] of [['high', 'IT', 60], ['middle', 'IT', 45], ['low', 'IT', 20], ['french', 'FR', 45]] as const) {
    await db().ebayListingIndex.create({ data: { marketplace: m, itemId: item, title: `Listing ${item}`, price: '122.00', currency: 'EUR', quantity: 5, productIds: ['e'] } })
    await db().ebayAd.create({ data: { campaignId: `e-${m}`, marketplace: `EBAY_${m}`, listingId: item, status: 'ACTIVE', bidPercentage: rate.toFixed(1) } })
  }
  await rebuildEbayListingEconomics()
}, 90_000)
afterAll(async () => { if (mode === undefined) delete process.env.NEXUS_RBAC_MODE; else process.env.NEXUS_RBAC_MODE = mode; await app?.close(); await database?.close() })
beforeEach(async () => {
  who = OWNER
  for (const k of Object.keys(proven)) delete proven[k]
  await db().advertisingActionLog.deleteMany({}); await db().campaignAction.deleteMany({}); await db().automationRule.deleteMany({}); await db().ebayAdsRule.deleteMany({}); await db().autopilotPlan.deleteMany({})
  await db().adsAutomationState.deleteMany({}); await db().marketingAutomationState.deleteMany({})
  await rebuildEbayListingEconomics()
  flushed.mockClear()
})

it('🔴 an exchange rate that is missing or old is named, with what counts meanwhile', async () => {
  const rates = async () => (await read<{ rates?: string[] }>('')).rates
  expect(await rates()).toBeUndefined()
  await db().marketplace.create({ data: { channel: 'AMAZON', code: 'SE', name: 'SE', region: 'EU', currency: 'SEK', language: 'sv' } }); await db().amazonAdsConnection.create({ data: { profileId: 'P-SE', marketplace: 'SE', isActive: true, mode: 'sandbox' } })
  try {
    expect(await rates()).toEqual(['Nexus has no exchange rate for SEK (Amazon Sweden), so it cannot turn the cost of your products into that money. What ads may cost there stays as it always was, and it can be wrong. It gets right in the night after a rate comes.'])
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'SEK', rate: '11', asOf: day(31) } })
    expect(await rates()).toEqual([expect.stringMatching(/^The last exchange rate for SEK \(Amazon Sweden\) is from \d{1,2} [A-Z][a-z]{2,3} \d{4}\. That is more than 30 days ago, so Nexus is careful: ads may never cost more there than with that rate\. New sales count with the next rate as soon as it comes\.$/)])
    await db().fxRate.create({ data: { fromCurrency: 'EUR', toCurrency: 'SEK', rate: '11', asOf: day(30) } }); expect(await rates()).toBeUndefined()
  } finally { await db().fxRate.deleteMany({}); await db().amazonAdsConnection.deleteMany({ where: { profileId: 'P-SE' } }); await db().marketplace.deleteMany({ where: { code: 'SE' } }) }
})

describe('rights', () => {
  it('reads ask for ads.view, the press for ads.automation.manage', () => {
    for (const path of ['/api/advertising/automation/tax-out', '/api/advertising/automation/tax-out/:shop/look']) expect(permissionForRoute('GET', path)).toBe(FEATURES.adsView)
    expect(permissionForRoute('POST', '/api/advertising/automation/tax-out/:shop')).toBe(FEATURES.adsAutomationManage)
  })
  it('no margin and no rate for a person who may not see them', async () => {
    proven.IT = 'without_tax'
    as(FEATURES.adsView)
    for (const shop of ['amazon', 'ebay']) {
      const text = JSON.stringify(await look(shop))
      expect(text).not.toMatch(/withTax|withoutTax|ratePct":(60|45|20)|firstRatePct/)
      expect(text).toContain('"down":'); expect(text).toContain('"taxPct":22')
    }
    as(FEATURES.adsView, FIELDS.financialsAdspendView)
    const rates = JSON.stringify(await look('ebay'))
    expect(rates).toContain('"firstRatePct":45'); expect(rates).not.toMatch(/withTax|withoutTax/)
  })
  it('off needs the right to raise as well: closed with the reason and the names of who has it, and the press is refused', async () => {
    await turnOn('ebay')
    as(...FULL.slice(0, 4))
    const { needs, who: names, look: l } = await answerOf('ebay', 'off')
    expect([needs, names]).toEqual(['raise', ['Ann Test', 'Olga Owner']])
    expect((await answerOf('ebay', 'on')).needs).toBeNull()
    expect(await press('ebay', { on: false, seen: l.seen, understood: true })).toMatchObject({ status: 403, body: { error: 'To let ads cost more needs the right to raise limits. These people can do it: Ann Test and Olga Owner.' } })
    expect((await state('EBAY')).on).toBe(true)
    as(...FULL)
    expect((await answerOf('ebay', 'off')).needs).toBeNull()
    expect((await turnOff('ebay')).status).toBe(200)
  })
  it('who may not see the numbers cannot switch them, in either direction', async () => {
    for (const one of [FIELDS.financialsMarginsView, FIELDS.financialsAdspendView]) {
      as(...FULL.filter((p) => p !== one))
      const a = await answerOf('ebay')
      expect(a.needs).toBe('money')
      expect((await press('ebay', { on: true, seen: a.look.seen })).status).toBe(403)
    }
    as(...FULL.filter((p) => p !== FEATURES.adsAutomationManage))
    expect((await answerOf('ebay')).needs).toBe('automation')
    expect((await state('EBAY')).on).toBe(false)
  })
  it('a wrong question is refused', async () => {
    expect((await press('etsy', { on: false })).status).toBe(400)
    expect((await press('ebay', { on: 'yes' })).status).toBe(400)
    expect((await app.inject({ url: '/api/advertising/automation/tax-out/ebay/look?to=maybe' })).statusCode).toBe(400)
  })
})

describe('the state', () => {
  it('nobody pressed it: off, and which markets would keep the number of today', async () => {
    proven.IT = 'without_tax'
    expect(await state('AMAZON')).toEqual({
      shop: 'AMAZON', on: false, since: null, by: null, last: null, says: ['If you switch it on, Amazon Germany keeps the number of today: not proven yet that Amazon counts ad sales there without the tax.', 'If you switch it on, the profit on the pages goes down at once, by the tax in the prices.'],
      markets: [{ market: 'DE', state: 'not_proven', taxPct: 19 }, { market: 'IT', state: 'works', taxPct: 22 }],
    })
    expect((await state('EBAY')).markets).toEqual([{ market: 'FR', state: 'no_rate', taxPct: null }, { market: 'IT', state: 'works', taxPct: 22 }])
  })
  it('reading writes nothing', async () => {
    await state('EBAY'); await look('ebay')
    expect(await db().marketingAutomationState.count()).toBe(0)
  })
})

describe('what changes', () => {
  it('🔴 Amazon, and no market is proven: the window says that no bid and no limit changes, but the profit on the pages does', async () => {
    const l = await look('amazon')
    expect(l.markets.some((m) => m.state === 'works')).toBe(false); expect(l.counts).toMatchObject({ down: 0, up: 0 })
    expect(l.says).toEqual([expect.stringMatching(/^If you switch it on, no bid and no limit changes yet: .+ keep the number of today: not proven yet/), 'But then the profit on the pages goes down at once, by the tax in the prices.', 'A target that you set for a product, a campaign or a word stays as it is.'])
  })
  it('Amazon: the ten products that change most, how many, and how many wait for the proof', async () => {
    proven.IT = 'without_tax'
    const l = await look('amazon')
    // The three dearest leave nothing for ads without the tax.
    expect(l.counts).toEqual({ down: 14, up: 0, toZero: 3, waits: 2 })
    expect(l.markets.map((m) => [m.market, m.state, m.down, m.up, m.same])).toEqual([['DE', 'not_proven', 0, 0, 2], ['IT', 'works', 14, 0, 0]])
    expect(l.raises).toBe(false)
    expect(l.most).toHaveLength(10)
    expect(l.most[0]).toEqual({ id: 'p11', name: 'Lamp p11', code: 'P11', market: 'IT', limitTax: { withTax: 19.8, withoutTax: 2.2, held: 'off' } })
    expect(l.most.every((x) => x.market === 'IT')).toBe(true)
    expect(l.movers).toEqual([])
    expect(l.says.at(-1)).toContain('Nothing moves a bid by itself because of this now.')
  })
  it('🔴 Amazon: an ad group whose number goes down because of a loss is named, with the products that lose', async () => {
    proven.IT = 'without_tax'
    // 14 products share one number. Three cost more than they sell for once the tax is out: 55,930 of 170,800 were left, 25,130 of 140,000 are.
    const l = await look('amazon'), name = (id: string) => ({ id, name: `Lamp ${id}`, code: id.toUpperCase() })
    expect(l.losses).toEqual({ count: 1, lines: [{ id: 'g-IT', campaign: 'IT', group: 'IT', market: 'IT', limitTax: { withTax: 32.7, withoutTax: 18, held: 'off', loses: 3 }, products: [name('p14'), name('p13'), name('p12')], more: 0 }] })
    // A person who may not see margins does not read who loses money, and a list that changed is another look.
    as(FEATURES.adsView); expect(await look('amazon')).not.toHaveProperty('losses'); who = OWNER
    await db().productProfitDaily.updateMany({ where: { productId: 'p14' }, data: { cogsCents: 9_900 } })
    const then = await look('amazon'); await db().productProfitDaily.updateMany({ where: { productId: 'p14' }, data: { cogsCents: 9_300 } })
    expect(then.losses!.lines[0]!.limitTax.withoutTax).toBe(17.5); expect(then.seen).not.toBe(l.seen)
    // Not proven anywhere: the same ad group, as one that would.
    delete proven.IT; expect((await look('amazon')).losses?.count).toBe(1); expect((await look('amazon', 'off')).losses).toBeUndefined()
  })
  it('Amazon: who takes it by itself; a target of its own or of the account comes before', async () => {
    const rule = (id: string, action: object, o: object = {}) => db().automationRule.create({ data: { id, name: id, trigger: 'T', actions: [{ type: 'bid_to_target_acos', ...action }], enabled: true, dryRun: false, autonomyLevel: 'AUTO', ...o } })
    await rule('earns', { profitMode: true }); await rule('asks', { profitMode: true }, { autonomyLevel: 'PROPOSE', dryRun: true }); await rule('own target', { profitMode: true, targetAcos: 0.2 }); await rule('flat', { profitMode: false }); await rule('is off', { profitMode: true }, { enabled: false })
    await db().autopilotPlan.create({ data: { id: 'plan', name: 'Plan', marketplace: 'IT', goal: 'PROFIT', autonomy: 'AUTO' } })
    await db().autopilotPlan.create({ data: { id: 'plan2', name: 'Plan with a target', marketplace: 'IT', goal: 'PROFIT', autonomy: 'AUTO', guardrails: { targetAcosPct: 25 } } })
    await db().adsAutomationState.create({ data: { id: 'singleton', autonomy: 'AUTO' } })
    expect((await look('amazon')).movers).toEqual([{ kind: 'rule', id: 'asks', name: 'asks', mode: 'ask' }, { kind: 'rule', id: 'earns', name: 'earns', mode: 'auto' }, { kind: 'plan', id: 'plan', name: 'Plan', mode: 'auto' }])
    await db().adsAutomationState.updateMany({ data: { halted: true } })
    expect((await look('amazon')).movers.map((m) => m.mode)).toEqual(['stopped', 'stopped', 'stopped'])
    await db().adsAutomationState.updateMany({ data: { halted: false, defaultTargetAcosPct: 30 } })
    const l = await look('amazon')
    expect(l.movers).toEqual([])
    expect(l.says).toContain('You have a target for the whole account. It comes before this number, so bid rules and plans do not change.')
  })
  it('eBay: the rates over the new limit first, and how far the first look can go', async () => {
    await db().ebayAdsRule.create({ data: { id: 'r1', name: 'To the limit', enabled: true, mode: 'AUTOPILOT', trigger: {}, action: { type: 'set_rate_to_breakeven_factor' } } })
    await db().ebayAdsRule.create({ data: { id: 'r2', name: 'Take out', enabled: true, mode: 'AUTOPILOT', trigger: {}, action: { type: 'pause_ad' } } })
    await db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTO' } })
    const l = await look('ebay')
    // France keeps its number: no tax rate, so nobody knows if a lower one waits there.
    expect(l.counts).toEqual({ down: 3, up: 0, toZero: 0, waits: 0, ratesOverNow: 1, ratesOverThen: 2 })
    expect(l.markets.map((m) => [m.market, m.state, m.down, m.up, m.same])).toEqual([['FR', 'no_rate', 0, 0, 1], ['IT', 'works', 3, 0, 0]])
    expect(l.movers).toEqual([{ kind: 'rule', id: 'r1', name: 'To the limit', mode: 'auto' }])
    expect(l.most.map((x) => [x.code, x.ratePct, x.firstRatePct, x.limitTax?.withTax, x.limitTax?.withoutTax])).toEqual([['high', 60, 45, 55.4, 37.4], ['middle', 45, 37.3, 55.4, 37.4], ['low', 20, null, 55.4, 37.4]])
    expect(l.says[0]).toBe('If you switch it on, eBay France keeps the number of today: the tax rate is not known. Set it in Insights, on the tab Tax.')
    // 90% is over the limit of today already. A rule brings it under that one at once (55.4), and from there a quarter at a time.
    await db().ebayAd.updateMany({ where: { listingId: 'high' }, data: { bidPercentage: '90.0' } })
    try { expect((await look('ebay')).most.map((x) => [x.code, x.firstRatePct])[0]).toEqual(['high', 55.4]) } finally { await db().ebayAd.updateMany({ where: { listingId: 'high' }, data: { bidPercentage: '60.0' } }) }
  })
})

describe('on', () => {
  it('without a look, or with an old one, nothing is switched and the look comes back', async () => {
    const blind = await press('amazon', { on: true })
    expect(blind).toMatchObject({ status: 409, body: { ok: false, error: 'Look first at what this changes, then switch it on.', look: { shop: 'AMAZON', to: 'on' } } })
    proven.IT = 'without_tax'
    const old = await press('amazon', { on: true, seen: blind.body.look!.seen })
    expect(old).toMatchObject({ status: 409, body: { error: 'Something changed since you read what this does. Look at it again, then switch it on.' } })
    expect((await state('AMAZON')).on).toBe(false)
    expect(await logs()).toEqual([])
    expect(await press('amazon', { on: true, seen: old.body.look!.seen })).toMatchObject({ status: 200, body: { ok: true, changed: true } })
  })
  it('Amazon: on, with who and when; the market that is proven counts without the tax, the other one says why not', async () => {
    proven.IT = 'without_tax'
    const limit = async (id: string, m: string) => (await breakevenByProduct([id], [m])).get(id)!.breakevenAcos, before = [await limit('p01', 'IT'), await limit('d1', 'DE')]
    const { body } = await turnOn('amazon')
    expect(body.switch).toMatchObject({ on: true, by: 'Ann Test', last: { on: true, by: 'Ann Test' } })
    expect(Date.now() - Date.parse(body.switch.since!)).toBeLessThan(60_000)
    expect(body.says).toEqual(['On, but Amazon Germany keeps the number of today: not proven yet that Amazon counts ad sales there without the tax.'])
    expect(await limit('p01', 'IT')).toBeLessThan(before[0]!)
    expect(await limit('d1', 'DE')).toBe(before[1])
    expect(flushed).toHaveBeenCalledTimes(1)
  })
  it('nothing proven yet: on, and it says that no bid and no limit changes', async () => {
    expect((await turnOn('amazon')).body.says).toEqual(['On, but no bid and no limit changes yet: Amazon Germany and Amazon Italy keep the number of today: not proven yet that Amazon counts ad sales there without the tax.', 'The profit on the pages is without the tax already.'])
  })
  it('eBay: the stored limits change with the press, and the switch of the other shop stays', async () => {
    const limitNow = async () => Number((await db().ebayListingEconomics.findFirst({ where: { itemId: 'high' } })).breakEvenAdRatePct)
    expect(await limitNow()).toBe(55.43)
    expect((await turnOn('ebay')).body.switch).toMatchObject({ shop: 'EBAY', on: true })
    expect(await limitNow()).toBe(37.39)
    expect((await state('AMAZON')).on).toBe(false)
    expect((await turnOff('ebay')).body).toMatchObject({ changed: true, switch: { on: false, since: null, by: null, last: { on: false, by: 'Ann Test' } } })
    expect(await limitNow()).toBe(55.43)
  })
  it('pressed twice: the second one changes nothing and writes no line', async () => {
    await turnOn('ebay')
    const since = (await state('EBAY')).since
    expect((await press('ebay', { on: true })).body).toMatchObject({ ok: true, changed: false })
    expect((await state('EBAY')).since).toBe(since)
    expect(await logs()).toHaveLength(1)
    await turnOff('ebay'); await press('ebay', { on: false })
    expect(await logs()).toHaveLength(2)
  })
})

describe('a market that is ready only after the press', () => {
  const limit = async (id: string, m: string) => (await breakevenByProduct([id], [m])).get(id)!.breakevenAcos
  it('🔴 Amazon: a market that is proven later lowers nothing by itself; it waits for its own press, and that window shows what it changes', async () => {
    proven.IT = 'without_tax'
    await turnOn('amazon')
    const was = [await limit('d1', 'DE'), await limit('p01', 'IT')], since = (await state('AMAZON')).since
    proven.DE = 'without_tax' // a release
    expect([await limit('d1', 'DE'), await limit('p01', 'IT')]).toEqual(was)
    expect((await breakevenByProduct(['d1'], ['DE'])).get('d1')!.limit.held).toBe('waits')
    const s = await state('AMAZON')
    expect(s.markets.map((m) => [m.market, m.state])).toEqual([['DE', 'waits'], ['IT', 'works']])
    expect(s.says).toEqual(['On, but Amazon Germany keeps the number of today: it was not ready when this was switched on, and waits for your yes.'])
    const l = await look('amazon')
    expect(l.markets.map((m) => [m.market, m.state, m.already ?? false, m.down, m.up, m.same])).toEqual([['DE', 'works', false, 2, 0, 0], ['IT', 'works', true, 0, 0, 14]])
    expect(l.counts).toMatchObject({ down: 2, up: 0 }); expect(l.most.map((x) => x.id).sort()).toEqual(['d1', 'd2']); expect(l.raises).toBe(false); expect(l.losses).toBeUndefined()
    expect((await press('amazon', { on: true, seen: 'an old one' })).status).toBe(409)
    const { body } = await press('amazon', { on: true, seen: l.seen })
    expect(body).toMatchObject({ changed: true, says: [], switch: { on: true, since, markets: [{ market: 'DE', state: 'works' }, { market: 'IT', state: 'works' }] } })
    expect(await limit('d1', 'DE')).toBeLessThan(was[0]!); expect(await limit('p01', 'IT')).toBe(was[1])
    expect((await logs()).map((x) => (x.payloadAfter as { markets?: string[] }).markets)).toEqual([['IT'], ['DE', 'IT']])
    expect((await press('amazon', { on: true })).body).toMatchObject({ changed: false }); expect(await logs()).toHaveLength(2)
    expect((await listControlChanges()).rows.filter((x) => x.kind === 'tax-out').map((x) => [x.from, x.to])).toEqual([['Without the tax: Italy', 'Without the tax: Germany and Italy'], ['With the tax in it', 'Without the tax']])
  })
  it('🔴 eBay: a market that gets its tax rate later keeps its limits, also after the nightly run, until its own press', async () => {
    const france = async () => Number((await db().ebayListingEconomics.findFirst({ where: { itemId: 'french' } })).breakEvenAdRatePct), rate = (vatRate: string | null) => db().marketplace.updateMany({ where: { channel: 'EBAY', code: 'FR' }, data: { vatRate, taxInclusive: vatRate !== null } })
    await turnOn('ebay')
    try {
      await rate('20.00'); await rebuildEbayListingEconomics()
      expect(await france()).toBe(55.43)
      expect((await state('EBAY')).markets).toEqual([{ market: 'FR', state: 'waits', taxPct: 20 }, { market: 'IT', state: 'works', taxPct: 22 }])
      const l = await look('ebay'); expect(l.counts).toMatchObject({ down: 1 }); expect(l.most.map((x) => x.code)).toEqual(['french'])
      expect((await press('ebay', { on: true, seen: l.seen })).body.changed).toBe(true); expect(await france()).toBeLessThan(40)
      // Off takes both back, and the next "on" asks for each market again.
      expect((await turnOff('ebay')).body.switch.on).toBe(false); expect(await france()).toBe(55.43)
    } finally { await rate(null) }
  })
  it('🔴 each market counts with the tax rate that its window showed, until the change of a person is taken over; a press for another market does not take it over unseen', async () => {
    const counted = async () => (await db().marketingAutomationState.findFirst({ where: { channel: 'EBAY' } }))?.taxOutRates, set = (country: string, ratePercent: number) => db().vatRate.create({ data: { country, area: '', ratePercent, fromDay: day(1), setBy: 'ann' } })
    await turnOn('ebay'); expect(await counted()).toEqual({ IT: { pct: 22 } })
    try {
      await set('IT', 25.25); await set('FR', 20)
      expect((await state('EBAY')).markets).toEqual([{ market: 'FR', state: 'waits', taxPct: 20 }, { market: 'IT', state: 'works', taxPct: 22 }])
      await turnOn('ebay'); expect((await logs()).map((l) => l.actionType)).toEqual(['set_tax_out', 'set_tax_out'])
      // The press writes the limits again, and with them the new rate and its line.
      expect(await counted()).toEqual({ FR: { pct: 20 }, IT: { pct: 25.25, was: 22 } }); expect((await state('EBAY')).markets).toEqual([{ market: 'FR', state: 'works', taxPct: 20 }, { market: 'IT', state: 'works', taxPct: 25.25 }])
      expect(await db().advertisingActionLog.findMany({ where: { actionType: 'tax_rate_moved' } })).toMatchObject([{ userId: 'user:ann', entityId: 'EBAY', payloadBefore: { market: 'IT', pct: 22 }, payloadAfter: { market: 'IT', pct: 25.25, fromDay: day(1).toISOString().slice(0, 10) } }])
      await turnOff('ebay'); expect(await counted()).toBeNull()
    } finally { await db().vatRate.deleteMany({}); await rebuildEbayListingEconomics() }
  })
})

describe('off again', () => {
  it('eBay: names each rate that rules lowered meanwhile, from where it stood first; what a person changed is not theirs', async () => {
    await turnOn('ebay')
    const rate = (item: string, to: number) => db().ebayAd.updateMany({ where: { listingId: item }, data: { bidPercentage: to.toFixed(1) } })
    // As the writer logs it (ebay-ads-write.service.ts): of a long write only the first 100 answers. `ok: null`: no answer in the log.
    const write = async (userId: string, item: string, from: number, to: number, ok: boolean | null = true) => {
      await db().campaignAction.create({ data: { channel: 'EBAY', actionType: 'bulk_update_ad_rates', userId, entityType: 'CAMPAIGN', entityId: 'E-IT', payloadBefore: { rates: { [item]: String(from) } }, payloadAfter: { rates: { [item]: to }, results: ok === null ? [] : [{ key: item, ok }] }, channelResponseStatus: ok === false ? 'FAILED' : 'SUCCESS' } })
      if (ok !== false) await rate(item, to)
    }
    await write('automation:ebay-ads', 'high', 60, 45); await write('automation:ebay-ads', 'high', 45, 33.8, null); await write('user:ann', 'middle', 45, 30); await write('automation:ebay-ads', 'low', 20, 15, false)
    const l = await look('ebay', 'off')
    expect(l.lowered).toEqual({ count: 1, lines: [{ id: 'E-IT|high', item: 'high', name: 'Listing high', fromPct: 60, toPct: 33.8, at: expect.any(String) }] })
    const words = ['The limits are the ones of today again at once.', 'Rates do not climb back by themselves.', '1 rate went down while this was on. It stays down until you take it back.']
    expect(l.says).toEqual(words)
    expect((await turnOff('ebay')).body.says).toEqual(words)
    // A person took it back: nothing is left to take back.
    await turnOn('ebay'); await write('automation:ebay-ads', 'high', 33.8, 30); await rate('high', 60)
    expect((await look('ebay', 'off')).lowered).toEqual({ count: 0, lines: [] })
    // On, off, on, off: what a rule lowered the first time stands in the second list too, as long as nobody set it since.
    await write('automation:ebay-ads', 'high', 60, 45); await turnOff('ebay')
    await write('automation:ebay-ads', 'middle', 45, 40) // while it was off: not because of the tax
    await turnOn('ebay'); await write('automation:ebay-ads', 'low', 20, 15)
    expect((await look('ebay', 'off')).lowered!.lines.map((l) => [l.item, l.fromPct, l.toPct])).toEqual([['high', 60, 45], ['low', 20, 15]])
    // A person sets one of them, lower still: that is their rate now.
    await write('user:ann', 'high', 45, 30); expect((await look('ebay', 'off')).lowered!.lines.map((l) => l.item)).toEqual(['low'])
    for (const [item, r] of [['high', 60], ['middle', 45], ['low', 20]] as const) await rate(item, r)
  })
  it('says it when the limits could not be written, and not that they are back at once', async () => {
    await turnOn('ebay')
    broken.table = 'product'
    const { body } = await turnOff('ebay')
    broken.table = null
    expect(body).toMatchObject({ changed: true, switch: { on: false } })
    expect(body.says).toEqual(['The limits of the listings could not be written now. They follow with the next nightly run; until then the ones of before hold.', 'Rates do not climb back by themselves.', 'No rule has lowered a rate while this was on.'])
  })
  it('turns off also when it cannot be read what rules lowered', async () => {
    await turnOn('ebay')
    const seen = (await look('ebay', 'off')).seen
    broken.table = 'campaignAction'
    // The list that the person saw a moment ago cannot be read any more: they are told that, and tick that.
    const first = await press('ebay', { on: false, seen, understood: true }), { status, body } = await turnOff('ebay')
    broken.table = null
    expect(first).toMatchObject({ status: 409, body: { look: { unread: true, raises: true, markets: [] } } })
    expect(status).toBe(200)
    expect(body).toMatchObject({ changed: true, switch: { on: false } })
    expect(body.says[2]).toBe('What rules lowered stands in the change log.')
    expect(await logs()).toHaveLength(2)
  })
  it('Amazon: bids climb back in steps', async () => {
    await turnOn('amazon')
    expect((await turnOff('amazon')).body.says.join(' ')).toContain('Bids do not jump back.')
  })
  it('without the list or the tick nothing is switched; the list counts what goes up', async () => {
    proven.IT = 'without_tax'
    await turnOn('amazon')
    const l = await look('amazon', 'off')
    expect(l).toMatchObject({ raises: true, counts: { down: 0, up: 14, toZero: 0, waits: 2 }, most: expect.arrayContaining([expect.objectContaining({ id: 'p11', limitTax: { withTax: 19.8, withoutTax: 2.2, held: null } })]) })
    expect(l.markets.map((m) => [m.market, m.down, m.up, m.same])).toEqual([['DE', 0, 0, 2], ['IT', 0, 14, 0]])
    expect(await press('amazon', { on: false })).toMatchObject({ status: 409, body: { error: 'Look first at what this changes, then switch it off.' } })
    expect(await press('amazon', { on: false, seen: l.seen })).toMatchObject({ status: 409, body: { error: 'Ads may cost more after this. Tick that you know it, then switch it off.' } })
    delete proven.IT
    expect(await press('amazon', { on: false, seen: l.seen, understood: true })).toMatchObject({ status: 409, body: { error: 'Something changed since you read what this does. Look at it again, then switch it off.' } })
    expect((await state('AMAZON')).on).toBe(true)
  })
  it('eBay: a rule on Auto that sets rates by the limit can lift them at once, and the look names it', async () => {
    const rule = (id: string, action: object, mode = 'AUTOPILOT') => db().ebayAdsRule.create({ data: { id, name: id, enabled: true, mode, trigger: {}, action } })
    await rule('down', { type: 'adjust_ad_rate', deltaPct: -10 }); await rule('part', { type: 'set_rate_to_breakeven_factor', factor: 0.8 }); await rule('up', { type: 'adjust_ad_rate', deltaPct: 10 }, 'SUGGEST')
    await db().marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'AUTO' } })
    await turnOn('ebay')
    const l = await look('ebay', 'off')
    expect(l.movers.map((m) => [m.id, m.mode, m.lifts ?? false])).toEqual([['down', 'auto', false], ['part', 'auto', true], ['up', 'ask', true]])
    expect(l.counts).toMatchObject({ down: 0, up: 3, ratesOverNow: 2, ratesOverThen: 1 })
    expect(l.says[1]).toBe('1 rule on Auto sets rates by the limit: it can raise a rate again, up to the limit, in one step.')
    expect(l.says.join(' ')).not.toContain('by themselves')
  })
})

describe('the change log', () => {
  it('each press stands under the switches and limits, with the person', async () => {
    await turnOn('ebay'); await turnOff('ebay'); await turnOn('amazon')
    const { rows } = await listControlChanges()
    expect(rows.map((r) => [r.kind, r.what, r.from, r.to, r.by])).toEqual([
      ['tax-out', 'What a sale leaves for ads: Amazon', 'With the tax in it', 'Without the tax', 'Ann Test'],
      ['tax-out', 'What a sale leaves for ads: eBay', 'Without the tax', 'With the tax in it', 'Ann Test'],
      ['tax-out', 'What a sale leaves for ads: eBay', 'With the tax in it', 'Without the tax', 'Ann Test'],
    ])
  })
})
