/**
 * The switches that take the sales tax out of what a sale leaves for ads: real requests on PostgreSQL (PGlite, production schema).
 *
 *   rights   reading: ads.view, without the money of whoever may not see it; pressing: ads.automation.manage
 *   on       only for what the person saw: without it, or when something changed since, nothing is switched and the look comes back
 *   says     which market keeps the number of today although it is on, and why
 *   off      at once, with true words: Amazon climbs in steps, eBay rates stay down, and which ones
 *   log      each press once, with who and when; a second press of the same writes nothing
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import type { AdsTaxLook, AdsTaxPressed, AdsTaxSwitch } from '@nexus/shared/ads-tax-switch'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { formulaDatabase } from '../test-support/formula-database.js'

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

const db = () => database.client as any
const proven = PROVEN_AD_SALES as Record<string, 'without_tax' | 'with_tax'>
const day = (ago: number) => new Date(new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10) + 'T00:00:00Z')
let app: FastifyInstance
let who: { isOwner: boolean; permissions: Set<string> }
const OWNER = { isOwner: true, permissions: new Set<string>() }
const read = async <T>(path: string) => (await app.inject({ url: `/api/advertising/automation/tax-out${path}` })).json() as T
const press = async (shop: string, body: object) => { const r = await app.inject({ method: 'POST', url: `/api/advertising/automation/tax-out/${shop}`, payload: body }); return { status: r.statusCode, body: r.json() as AdsTaxPressed & { error?: string; look?: AdsTaxLook } } }
const state = async (shop: string) => (await read<{ shops: AdsTaxSwitch[] }>('')).shops.find((s) => s.shop === shop)!
const look = (shop: string, to = 'on') => read<AdsTaxLook>(`/${shop}/look?to=${to}`)
const turnOn = async (shop: string) => press(shop, { on: true, seen: (await look(shop)).seen })
const logs = () => db().advertisingActionLog.findMany({ where: { actionType: 'set_tax_out' }, orderBy: { createdAt: 'asc' } })

const mode = process.env.NEXUS_RBAC_MODE
beforeAll(async () => {
  process.env.NEXUS_RBAC_MODE = 'enforce'
  database = await formulaDatabase()
  app = Fastify()
  app.addHook('onRequest', async (request) => { Object.assign(request, { authUser: { id: 'ann' }, __rbacResolved: who }) })
  await app.register(advertisingTaxSwitchRoutes, { prefix: '/api' })
  await db().userProfile.create({ data: { id: 'ann', displayName: 'Ann Test', email: 'ann@example.test' } })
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

describe('rights', () => {
  it('reads ask for ads.view, the press for ads.automation.manage', () => {
    for (const path of ['/api/advertising/automation/tax-out', '/api/advertising/automation/tax-out/:shop/look']) expect(permissionForRoute('GET', path)).toBe(FEATURES.adsView)
    expect(permissionForRoute('POST', '/api/advertising/automation/tax-out/:shop')).toBe(FEATURES.adsAutomationManage)
  })
  it('no margin and no rate for a person who may not see them', async () => {
    proven.IT = 'without_tax'
    who = { isOwner: false, permissions: new Set([FEATURES.adsView]) }
    for (const shop of ['amazon', 'ebay']) {
      const text = JSON.stringify(await look(shop))
      expect(text).not.toMatch(/withTax|withoutTax|ratePct":(60|45|20)|firstRatePct/)
      expect(text).toContain('"lower":'); expect(text).toContain('"taxPct":22')
    }
    who = { isOwner: false, permissions: new Set([FEATURES.adsView, FIELDS.financialsAdspendView]) }
    const rates = JSON.stringify(await look('ebay'))
    expect(rates).toContain('"firstRatePct":45'); expect(rates).not.toMatch(/withTax|withoutTax/)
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
      shop: 'AMAZON', on: false, since: null, by: null, last: null, says: ['Switched on now, Amazon Germany would keep the number of today: not proven yet that Amazon counts ad sales there without the tax.'],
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
  it('Amazon: the ten products that change most, how many, and how many wait for the proof', async () => {
    proven.IT = 'without_tax'
    const l = await look('amazon')
    // The three dearest leave nothing for ads without the tax.
    expect(l.counts).toEqual({ lower: 14, toZero: 3, waits: 2 })
    expect(l.most).toHaveLength(10)
    expect(l.most[0]).toEqual({ id: 'p11', name: 'Lamp p11', code: 'P11', market: 'IT', limitTax: { withTax: 19.8, withoutTax: 2.2, held: 'off' } })
    expect(l.most.every((x) => x.market === 'IT')).toBe(true)
    expect(l.movers).toEqual([])
    expect(l.says.at(-1)).toContain('Nothing moves a bid by itself because of this now.')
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
    expect(l.counts).toEqual({ lower: 3, toZero: 0, waits: 1, ratesOverToday: 1, ratesOverThen: 2 })
    expect(l.movers).toEqual([{ kind: 'rule', id: 'r1', name: 'To the limit', mode: 'auto' }])
    expect(l.most.map((x) => [x.code, x.ratePct, x.firstRatePct, x.limitTax?.withTax, x.limitTax?.withoutTax])).toEqual([['high', 60, 45, 55.4, 37.4], ['middle', 45, 37.3, 55.4, 37.4], ['low', 20, null, 55.4, 37.4]])
    expect(l.says[0]).toBe('Switched on now, eBay France would keep the number of today: the tax rate is not known.')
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
  it('nothing proven yet: on, and it says that nothing changes', async () => {
    expect((await turnOn('amazon')).body.says).toEqual(['On, but nothing changes yet: Amazon Germany and Amazon Italy keep the number of today: not proven yet that Amazon counts ad sales there without the tax.'])
  })
  it('eBay: the stored limits change with the press, and the switch of the other shop stays', async () => {
    const limitNow = async () => Number((await db().ebayListingEconomics.findFirst({ where: { itemId: 'high' } })).breakEvenAdRatePct)
    expect(await limitNow()).toBe(55.43)
    expect((await turnOn('ebay')).body.switch).toMatchObject({ shop: 'EBAY', on: true })
    expect(await limitNow()).toBe(37.39)
    expect((await state('AMAZON')).on).toBe(false)
    expect((await press('ebay', { on: false })).body).toMatchObject({ changed: true, switch: { on: false, since: null, by: null, last: { on: false, by: 'Ann Test' } } })
    expect(await limitNow()).toBe(55.43)
  })
  it('pressed twice: the second one changes nothing and writes no line', async () => {
    await turnOn('ebay')
    const since = (await state('EBAY')).since
    expect((await press('ebay', { on: true })).body).toMatchObject({ ok: true, changed: false })
    expect((await state('EBAY')).since).toBe(since)
    expect(await logs()).toHaveLength(1)
    await press('ebay', { on: false }); await press('ebay', { on: false })
    expect(await logs()).toHaveLength(2)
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
    const words = ['The limits are the ones of today again at once.', 'Rates do not climb back by themselves. 1 rate went down since the switch is on, and it stays down until you take it back.']
    expect(l.says).toEqual(words)
    expect((await press('ebay', { on: false })).body.says).toEqual(words)
    // A person took it back: nothing is left to take back.
    await turnOn('ebay'); await write('automation:ebay-ads', 'high', 33.8, 30); await rate('high', 60)
    expect((await look('ebay', 'off')).lowered).toEqual({ count: 0, lines: [] })
    for (const [item, r] of [['high', 60], ['middle', 45], ['low', 20]] as const) await rate(item, r)
  })
  it('says it when the limits could not be written, and not that they are back at once', async () => {
    await turnOn('ebay')
    broken.table = 'product'
    const { body } = await press('ebay', { on: false })
    broken.table = null
    expect(body).toMatchObject({ changed: true, switch: { on: false } })
    expect(body.says).toEqual(['The limits of the listings could not be written now. They follow with the next nightly run; until then the ones of before hold.', 'Rates do not climb back by themselves. No rule has lowered one since the switch is on.'])
  })
  it('turns off also when it cannot be read what rules lowered', async () => {
    await turnOn('ebay')
    broken.table = 'campaignAction'
    const { status, body } = await press('ebay', { on: false })
    broken.table = null
    expect(status).toBe(200)
    expect(body).toMatchObject({ changed: true, switch: { on: false } })
    expect(body.says[1]).toBe('Rates do not climb back by themselves. What rules lowered stands in the change log.')
    expect(await logs()).toHaveLength(2)
  })
  it('Amazon: bids climb back in steps', async () => {
    await turnOn('amazon')
    expect((await press('amazon', { on: false })).body.says.join(' ')).toContain('Bids do not jump back.')
  })
})

describe('the change log', () => {
  it('each press stands under the switches and limits, with the person', async () => {
    await turnOn('ebay'); await press('ebay', { on: false }); await turnOn('amazon')
    const { rows } = await listControlChanges()
    expect(rows.map((r) => [r.kind, r.what, r.from, r.to, r.by])).toEqual([
      ['tax-out', 'What a sale leaves for ads: Amazon', 'With the tax in it', 'Without the tax', 'Ann Test'],
      ['tax-out', 'What a sale leaves for ads: eBay', 'Without the tax', 'With the tax in it', 'Ann Test'],
      ['tax-out', 'What a sale leaves for ads: eBay', 'With the tax in it', 'Without the tax', 'Ann Test'],
    ])
  })
})
