/**
 * GET /api/advertising/one/… on a real PostgreSQL (PGlite, production schema), business profiles ON: what stands on the page
 * of one campaign, one ad group and one portfolio.
 *
 *   head      the same numbers as the line in the list; by Nexus' id and by the shop's number; the cap of a portfolio
 *   blocked   where a word is blocked, did the shop take it, and what it cost before
 *   workers   the plan first; a rule tied here and switched off says so
 *   history   who and what in plain kinds, the way back, a refused number that can be sent once more
 *   rights    without the money rights no money leaves, also not inside the history
 *
 * Values are made up (public repo).
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AdsManagerAnswer } from '@nexus/shared/ads-manager'
import type { AdsOneAbout, AdsOneAutomation, AdsOneBlockedAnswer, AdsOneCampaign, AdsOneGroup, AdsOneHistory, AdsOnePortfolio, AdsOneProducts } from '@nexus/shared/ads-one'
import { financialFilterHook } from '../lib/auth/field-filter.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => ({ redis: { connection: { get: async () => null, set: async () => 'OK', scan: async () => ['0', []], del: async () => 0 } } }))

const A = 'ads_one_alpha', FROM = '2026-03-11', TO = '2026-03-20', DAYS = `from=${FROM}&to=${TO}`
const OWNER: ResolvedPermissions = { isOwner: true, permissions: new Set() }
let permissions = OWNER, app: FastifyInstance
const day = (d: string) => new Date(`${d}T00:00:00Z`), ago = (hours: number) => new Date(Date.now() - hours * 3_600_000)
const ask = async <T>(path: string, status = 200): Promise<T> => {
  const r = await app.inject({ url: `/api/advertising/${path}` })
  expect([r.statusCode, status === 200 ? '' : r.body]).toEqual([status, status === 200 ? '' : r.body])
  return r.json() as T
}

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live') // what the page says about writing; nothing here calls Amazon
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
  await withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, async () => {
    const c = database.client as any
    for (const [channel, code] of [['AMAZON', 'IT'], ['EBAY', 'IT']]) await c.marketplace.create({ data: { channel, code, name: `${channel} ${code}`, region: 'EU', currency: 'EUR', language: 'it' } })
    await c.amazonAdsConnection.create({ data: { profileId: 'P-IT', marketplace: 'IT', isActive: true, mode: 'production', writesEnabledAt: new Date() } })
    await c.product.create({ data: { id: 'glove', sku: 'GLOVE', name: 'Test glove', basePrice: '50.00', status: 'ACTIVE' } })
    await c.product.create({ data: { id: 'glove-m', sku: 'GLOVE-M', name: 'Test glove M', basePrice: '50.00', status: 'ACTIVE', parentId: 'glove', amazonAsin: 'B0GLOVEM00' } })

    const campaign = (id: string, name: string, data = {}) => c.campaign.create({ data: { id, name, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', targetingType: 'MANUAL', marketplace: 'IT', externalCampaignId: `X-${id}`, dailyBudget: '10.00', startDate: day('2026-01-01'), liveBidWritesEnabled: true, portfolioId: 'pf1', ...data } })
    await campaign('words', 'Words', { dynamicBidding: { targetAcos: 0.25 } })
    await campaign('broad', 'Broad')
    await c.adSchedule.create({ data: { id: 'plan1', campaignId: 'words', name: 'Quiet nights', enabled: true, windows: [] } })
    await c.amazonAdsPortfolio.create({ data: { profileId: 'P-IT', externalPortfolioId: 'pf1', name: 'Winter', state: 'ENABLED', budgetAmount: '100.00', budgetCurrencyCode: 'EUR', budgetPolicy: 'MONTHLY_RECURRING', lastSyncedAt: day('2026-03-20') } })
    for (const [id, campaignId] of [['g1', 'words'], ['g2', 'words'], ['g3', 'broad']]) await c.adGroup.create({ data: { id, campaignId, externalAdGroupId: `X-${id}`, name: `Group ${id}`, defaultBidCents: 40 } })
    for (const [id, adGroupId] of [['a1', 'g1'], ['a2', 'g3']]) await c.adProductAd.create({ data: { id, adGroupId, productId: 'glove-m', asin: 'B0GLOVEM00', sku: 'GLOVE-M', externalAdId: `X-${id}` } })
    const target = (id: string, adGroupId: string, expressionValue: string, data = {}) => c.adTarget.create({ data: { id, adGroupId, externalTargetId: `X-${id}`, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue, bidCents: 40, ...data } })
    await target('t1', 'g1', 'warm glove')
    await target('t2', 'g1', 'winter glove', { bidCents: 55 })
    await target('n1', 'g1', 'cheap glove', { isNegative: true, negativeLevel: 'CAMPAIGN', createdAt: day('2026-03-18') })
    await target('n2', 'g2', 'kids', { isNegative: true, negativeLevel: 'AD_GROUP', externalTargetId: null, expressionType: 'PHRASE' })

    const row = (entityType: string, id: string, date: string, spend: number, sales: number) => c.amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day(date), entityType, entityId: `X-${id}`, localEntityId: id, impressions: spend * 2, clicks: spend / 10, costMicros: BigInt(spend) * 10_000n, sales7dCents: sales, orders7d: sales ? 1 : 0, currencyCode: 'EUR', reportedAt: day('2026-03-20') } })
    await row('CAMPAIGN', 'words', '2026-03-12', 600, 5000)
    await row('CAMPAIGN', 'words', '2026-03-13', 400, 0)
    await row('CAMPAIGN', 'broad', '2026-03-12', 200, 0)
    await c.amazonAdsDailyPerformance.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day('2026-03-12'), entityType: 'AD_TARGET', entityId: 'X-t1', localEntityId: 't1', impressions: 100, clicks: 10, costMicros: 3_000_000n, sales7dCents: 3000, orders7d: 2, units7d: 3, salesSameSku7dCents: 2000, unitsSameSku7d: 2, ordersSameSku7d: 1, currencyCode: 'EUR', reportedAt: day('2026-03-20') } })
    await c.amazonAdsReportJob.create({ data: { profileId: 'P-IT', adProduct: 'SPONSORED_PRODUCTS', reportTypeId: 'spTargeting', externalReportId: 'r2', startDate: day('2026-03-01'), endDate: day('2026-03-20'), configuration: {}, status: 'COMPLETED', ingestedAt: new Date() } })
    await c.amazonAdsReportJob.create({ data: { profileId: 'P-IT', adProduct: 'SPONSORED_PRODUCTS', reportTypeId: 'spCampaigns', externalReportId: 'r1', startDate: day('2026-03-01'), endDate: day('2026-03-20'), configuration: {}, status: 'COMPLETED', ingestedAt: new Date() } })
    await c.amazonAdsSearchTerm.create({ data: { profileId: 'P-IT', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: day('2026-03-12'), campaignId: 'X-words', adGroupId: 'X-g1', matchType: 'BROAD', query: 'cheap glove', impressions: 100, clicks: 9, costMicros: 4_200_000n, orders7d: 0, sales7dCents: 0, currencyCode: 'EUR' } })

    await c.automationRule.create({ data: { id: 'cfxrule000000000000000001', name: 'Too expensive, bid down', domain: 'advertising', trigger: 'KEYWORD_PERFORMANCE', conditions: [], actions: [], enabled: true } })
    // What was changed: a budget by hand two days ago, a bid by a rule, and many bids of the plan in one minute.
    const change = (data: Record<string, unknown>) => c.campaignBidHistory.create({ data })
    await change({ entityType: 'CAMPAIGN', entityId: 'words', campaignId: 'words', field: 'dailyBudget', oldValue: '8.00', newValue: '10.00', changedBy: 'user:u1', changedAt: ago(48), reason: null })
    await change({ entityType: 'AD_TARGET', entityId: 't1', campaignId: 'words', field: 'bid', oldValue: '60', newValue: '51', changedBy: 'automation:cfxrule000000000000000001', changedAt: ago(30), reason: 'ACoS 52% on 19 clicks' })
    await change({ entityType: 'CAMPAIGN', entityId: 'broad', campaignId: 'broad', field: 'dailyBudget', oldValue: '9.00', newValue: '10.00', changedBy: 'user:u1', changedAt: ago(20), reason: null })
    await change({ entityType: 'CAMPAIGN', entityId: 'broad', campaignId: 'broad', field: 'portfolioId', oldValue: null, newValue: 'pf1', changedBy: 'user:u1', changedAt: ago(21), reason: null })
    // A lock and a limit: only the log knows them, and they end in Nexus.
    const log = (actionType: string, payloadBefore: object, payloadAfter: object, at: Date) => c.advertisingActionLog.create({ data: { userId: 'user:u1', actionType, entityType: 'CAMPAIGN', entityId: 'words', payloadBefore, payloadAfter, amazonResponseStatus: 'SUCCESS', createdAt: at } })
    await log('set_campaign_authority_pins', { pinBids: false, pinPlacement: false, pinBudget: false }, { pinBids: true, pinPlacement: false, pinBudget: false }, ago(26))
    await c.advertisingActionLog.create({ data: { userId: 'user:u1', actionType: 'AD_BUDGET_UPDATE', entityType: 'CAMPAIGN', entityId: 'words', payloadBefore: { dailyBudget: 10 }, payloadAfter: { dailyBudget: 13 }, amazonResponseStatus: 'CANCELLED', createdAt: ago(60), evidence: { stopped: { by: 'user:u1', at: ago(60).toISOString() } } } })
    await log('set_campaign_bid_bounds', { minBidCents: null, maxBidCents: 180 }, { maxBidCents: 190 }, ago(27))

    const connection = (await c.channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER' } })).id
    await c.ebayCampaign.create({ data: { id: 'rates', channelConnectionId: connection, marketplace: 'EBAY_IT', externalCampaignId: 'E-1', name: 'Rates', fundingStrategy: 'STANDARD', fundingModel: 'COST_PER_SALE', bidPercentage: '6.50', status: 'RUNNING', startDate: day('2026-01-01'), isRulesBased: true, campaignCriterion: { autoSelectFutureInventory: true, selectionRules: [{ brands: ['Testbrand'], minPrice: 20 }] } } })
    await c.ebayAd.create({ data: { id: 'l1', campaignId: 'rates', marketplace: 'EBAY_IT', listingId: '1001', status: 'ACTIVE', bidPercentage: '7.00' } })
    await c.campaignAction.create({ data: { channel: 'EBAY', actionType: 'bulk_update_ad_rates', entityType: 'CAMPAIGN', entityId: 'E-1', userId: 'user:u1', payloadBefore: { rates: { 1001: 7 } }, payloadAfter: { rates: { 1001: 9 }, results: [{ ok: true }] }, channelResponseStatus: 'SUCCESS' } })
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { ;(request as any).__rbacResolved = permissions; withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, async () => done()) })
  app.addHook('preSerialization', financialFilterHook)
  await app.register((await import('./advertising-manager.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./advertising-one.routes.js')).default, { prefix: '/api' })
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close?.(); vi.unstubAllEnvs() })

describe('what stands above the lists', () => {
  it('a campaign has the numbers of its line in the list, by its id and by the shop’s number', async () => {
    const [head, list] = [await ask<AdsOneCampaign>(`one/campaign/words?${DAYS}`), await ask<AdsManagerAnswer>(`manager/lines?${DAYS}&level=campaigns&campaign=words&sets=settings`)]
    expect(head.line.numbers).toEqual(list.lines[0]!.numbers)
    expect([head.line.numbers.spendCents, head.line.numbers.salesCents, head.line.numbers.acos]).toEqual([1000, 5000, 20])
    expect(head.line.settings).toMatchObject({ budgetCents: 1000, targetAcosPct: 25 })
    expect(head.counts).toMatchObject({ keywords: 2, blocked: 2, products: 1, groups: 2 })
    expect(head.summary.total.numbers.cost).toEqual([expect.objectContaining({ currency: 'EUR', spendCents: 1000 })])
    expect((await ask<AdsOneCampaign>(`one/campaign/X-words?${DAYS}`)).line.id).toBe('words')
  })
  it('an ad group says its campaign and how many keywords have its start bid', async () => {
    const head = await ask<AdsOneGroup>(`one/group/g1?${DAYS}`)
    expect([head.line.name, head.campaign.id, head.onStartBid]).toEqual(['Group g1', 'words', 1])
  })
  it('a portfolio adds up its campaigns, and knows what the guard of page one may do', async () => {
    const head = await ask<AdsOnePortfolio>(`one/portfolio/pf1?${DAYS}`)
    expect([head.line.name, head.line.numbers.spendCents, head.line.cap?.amountCents, head.products]).toEqual(['Winter', 1200, 10_000, 1])
    expect(['off', 'observe', 'auto']).toContain(head.guard)
    const p = await ask<AdsOneProducts>(`one/portfolio/pf1/products?${DAYS}`)
    expect([p.campaigns, p.products.map((x) => [x.sku, x.campaigns])]).toEqual([2, [['GLOVE-M', 2]]])
  })
  it('its product and the other campaigns of it, the largest cost first', async () => {
    const about = await ask<AdsOneAbout>(`one/campaign/broad/about?${DAYS}`)
    expect([about.product?.id, about.campaigns.map((x) => x.id)]).toEqual(['glove', ['words', 'broad']])
    expect(Math.round(about.sharePct!)).toBe(17)
  })
  it('eBay: the rule that picks the listings, and the span of the rates', async () => {
    const head = await ask<AdsOneCampaign>(`one/campaign/rates?${DAYS}`)
    expect(head.ebay).toMatchObject({ picksNew: true, picksBy: [{ brands: ['Testbrand'], minPrice: 20, maxPrice: null }] })
  })
  it('what is not here is a plain 404, and a wrong question says what is wrong', async () => {
    for (const p of ['one/campaign/nobody', 'one/group/nobody', 'one/portfolio/nobody', 'one/blocked?campaign=nobody', 'one/history?campaign=nobody']) expect((await ask<{ error: string }>(p, 404)).error).toMatch(/is not in Nexus/)
    for (const p of ['one/blocked', 'one/blocked?campaign=a&group=b', 'one/history', 'one/campaign/words?from=2026-02-31&to=2026-03-01']) await ask(p, 400)
  })
})

describe('the keywords of a campaign', () => {
  it('with `sets=orders` each one says what was sold: pieces, the same product, the others', async () => {
    const plain = await ask<AdsManagerAnswer>(`manager/lines?${DAYS}&level=keywords&campaign=words`), wide = await ask<AdsManagerAnswer>(`manager/lines?${DAYS}&level=keywords&campaign=words&sets=orders`)
    expect(plain.lines.every((l) => !('orders' in l))).toBe(true)
    const t1 = wide.lines.find((l) => (l as { id: string }).id === 't1') as unknown as { orders: Record<string, number | null> }
    expect(t1.orders).toMatchObject({ units: 3, aspCents: 1000, sameProductSalesCents: 2000, otherSalesCents: 1000 })
    expect(wide.totals[0]!.orders).toMatchObject({ units: 3 })
    expect(wide.lines.map((l) => (l as { numbers: unknown }).numbers)).toEqual(plain.lines.map((l) => (l as { numbers: unknown }).numbers))
  })
})

describe('blocked words', () => {
  it('where each holds, did Amazon take it, and what it cost before', async () => {
    const a = await ask<AdsOneBlockedAnswer>('one/blocked?campaign=words')
    const by = new Map(a.lines.map((l) => [l.id, l]))
    expect(by.get('n1')).toMatchObject({ word: 'cheap glove', match: 'exact', where: { kind: 'campaign', id: 'words' }, shop: 'arrived', status: 'on', before: { clicks: 9, spendCents: 420 } })
    expect(by.get('n2')).toMatchObject({ match: 'phrase', where: { kind: 'group', id: 'g2' }, shop: 'refused', why: expect.any(String) })
    expect(a.total).toBe(2)
    // In an ad group only its own: a block of the whole campaign is not one of the ad group.
    expect((await ask<AdsOneBlockedAnswer>('one/blocked?group=g2')).lines.map((l) => l.id)).toEqual(['n2'])
  })
})

describe('what works on it', () => {
  it('the hourly plan stands first and says that it wins', async () => {
    const { workers } = await ask<AdsOneAutomation>('one/automation?campaign=words')
    expect(workers[0]).toMatchObject({ kind: 'plan', name: 'Quiet nights', level: 'AUTO', note: 'first', campaigns: 1 })
    expect((await ask<AdsOneAutomation>('one/automation?campaign=broad')).workers.filter((w) => w.kind === 'plan')).toEqual([])
  })
  it('a rule on Auto whose own switch says "ask" is on "Ask me", says that it asks by itself, and sets no budget; one without it is on Auto and does', async () => {
    const inside = <T>(run: () => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, run), ids = ['cfxrule000000000000000011', 'cfxrule000000000000000012'] as const
    const make = (id: string, control: string, campaignId: string) => inside(async () => {
      await database.client.automationRule.create({ data: { id, name: control, domain: 'advertising', trigger: 'SCHEDULE', conditions: [], actions: [{ type: 'budget', control }], enabled: true, dryRun: false, autonomyLevel: 'AUTO', scopeCampaignId: campaignId } as never })
      await database.client.campaignRuleAssignment.create({ data: { kind: 'budget', campaignId, ruleId: id } as never })
    })
    await make(ids[0], 'manual', 'broad'); await make(ids[1], 'automate', 'words')
    try {
      const one = async (campaign: string, id: string) => (await ask<AdsOneAutomation>(`one/automation?campaign=${campaign}`)).workers.find((w) => w.id === id), sets = async (campaign: string) => (await ask<AdsManagerAnswer>(`manager/lines?${DAYS}&level=campaigns&campaign=${campaign}&sets=auto`)).lines[0]
      expect(await one('broad', ids[0])).toMatchObject({ level: 'PROPOSE', asks: true }); const auto = await one('words', ids[1]); expect(auto).toMatchObject({ level: 'AUTO' }); expect(auto).not.toHaveProperty('asks')
      expect(JSON.stringify((await sets('broad'))!.auto!.budgetSetBy)).not.toContain(ids[0]); expect(JSON.stringify((await sets('words'))!.auto!.budgetSetBy)).toContain(ids[1])
    } finally { await inside(async () => { await database.client.campaignRuleAssignment.deleteMany({ where: { ruleId: { in: [...ids] } } }); await database.client.automationRule.deleteMany({ where: { id: { in: [...ids] } } }) }) }
  })
})

describe('the history', () => {
  it('says who and what in plain kinds; money in the smallest unit', async () => {
    const { changes } = await ask<AdsOneHistory>('one/history?campaign=words')
    const budget = changes.find((c) => c.what === 'budget')!, bid = changes.find((c) => c.what === 'bid')!
    expect(budget).toMatchObject({ who: { kind: 'person' }, unit: 'money', before: '800', after: '1000', about: null })
    expect(bid).toMatchObject({ who: { kind: 'rule', name: 'Too expensive, bid down' }, unit: 'money', before: '60', after: '51', about: 'warm glove', why: 'ACoS 52% on 19 clicks' })
    // A bid older than 24 hours has no way back any more.
    expect(bid.back.can).not.toBe('rule')
    if (bid.back.can === 'back') expect(Date.parse(bid.back.until!)).toBeLessThan(Date.now())
    expect(changes.some((c) => c.campaign?.id === 'broad')).toBe(false)
  })
  it('a lock and a limit say what they are, and that no shop got them', async () => {
    const { changes } = await ask<AdsOneHistory>('one/history?campaign=words')
    expect(changes.find((c) => c.what === 'locks')).toMatchObject({ before: null, after: 'bids', shop: 'nexus' })
    expect(changes.find((c) => c.what === 'limits_bid')).toMatchObject({ unit: 'range', before: '|180', after: '|190', shop: 'nexus' })
  })
  it('a change that was stopped before it was sent is "stopped": nobody refused it, and it is not offered to be sent again', async () => {
    const { changes } = await ask<AdsOneHistory>('one/history?campaign=words')
    const it = changes.find((c) => c.shop === 'stopped')!
    expect(it).toMatchObject({ what: 'budget', before: '1000', after: '1300', why: 'stopped before it was sent', back: { can: 'no', why: '' } })
    expect(it.resend).toBeUndefined()
    expect(changes.filter((c) => c.shop === 'refused')).toEqual([])
  })
  it('a portfolio is said by its name, not by its number', async () => {
    const { changes } = await ask<AdsOneHistory>('one/history?campaign=broad')
    expect(changes.find((c) => c.what === 'portfolio')).toMatchObject({ before: null, after: 'Winter', unit: 'word' })
  })
  it('a portfolio has the changes of all its campaigns; older ones come with `before`', async () => {
    const all = await ask<AdsOneHistory>('one/history?portfolio=pf1')
    expect(new Set(all.changes.map((c) => c.campaign?.id))).toEqual(new Set(['words', 'broad']))
    const before = new Date(Date.now() - 24 * 3_600_000).toISOString(), older = await ask<AdsOneHistory>(`one/history?portfolio=pf1&before=${encodeURIComponent(before)}`)
    expect(older.changes.every((c) => c.at < before)).toBe(true)
    expect(older.changes.some((c) => c.campaign?.id === 'broad')).toBe(false)
    expect(Math.round((Date.parse(older.to) - Date.parse(older.from)) / 86_400_000)).toBe(60)
  })
  it('eBay: a rate by hand has no way back, but its old number to set again', async () => {
    const { changes } = await ask<AdsOneHistory>('one/history?campaign=rates')
    expect(changes[0]).toMatchObject({ what: 'rate', before: '7%', after: '9%', back: { can: 'no' }, resend: { way: 'old', id: '1001', value: '7' } })
  })
})

describe('who may see what', () => {
  it('without the money rights no money leaves: not above the list, not in the products, not inside the history', async () => {
    permissions = { isOwner: false, permissions: new Set() }
    try {
      for (const p of [`one/campaign/words?${DAYS}`, `one/campaign/rates?${DAYS}`, `one/portfolio/pf1?${DAYS}`, `one/portfolio/pf1/products?${DAYS}`, `one/campaign/words/about?${DAYS}`, 'one/blocked?campaign=words']) {
        const text = JSON.stringify(await ask(p))
        for (const key of ['spendCents', 'salesCents', 'budgetCents', 'targetAcosPct', 'ratePct', 'rates', 'sharePct', 'losesOver', 'losesOverPct']) expect([p, key, text.includes(`"${key}":`)]).toEqual([p, key, false])
      }
      for (const p of ['one/history?campaign=words', 'one/history?campaign=rates']) {
        const { changes } = await ask<AdsOneHistory>(p)
        expect(changes.length).toBeGreaterThan(0)
        for (const c of changes.filter((x) => ['budget', 'bid', 'rate'].includes(x.what))) expect([c.before, c.after, c.why, c.resend]).toEqual([null, null, null, undefined])
      }
    } finally { permissions = OWNER }
  })
})
