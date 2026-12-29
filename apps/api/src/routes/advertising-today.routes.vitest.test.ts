/**
 * Suggestions, Alerts & health and the Change log: the real routes on PGlite with the production schema. What a person says about an
 * alert and their own limits are kept and come back; the log of both shops, its tiles, its file and its notes; who may see what. No
 * request of these reads writes, and no mark sends anything. Every name is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdsTodayAlerts, AdsTodayAsks, AdsTodayHealth, AdsTodayLimit, AdsTodayLog, AdsTodayLogHead, AdsTodayRun, AdsTodayWeek } from '@nexus/shared/ads-today'
import { ADS_TODAY_FATE } from '@nexus/shared/ads-today'
import { formulaDatabase } from '../test-support/formula-database.js'
import { withoutTimes } from '../test-support/without-times.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, p) => Reflect.get(database.client, p) }) }))
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
// The log is kept for half a minute, so that its page and its tiles read once. Here each request reads by itself.
const { read } = vi.hoisted(() => ({ read: [] as string[] }))
vi.mock('../services/advertising/today/shared-read.js', () => ({ sharedRead: async (key: string, _s: number, work: () => Promise<unknown>) => { read.push(key); return work() } }))
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
let app: FastifyInstance, sees: string[] = []
const ask = async <T>(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, status = 200): Promise<T> => { const r = await app.inject({ method, url: `/api/advertising/today/${path}`, ...(payload ? { payload } : {}) }); expect(r.statusCode, r.body.slice(0, 300)).toBe(status); return (r.headers['content-type']?.toString().includes('json') ? r.json() : r.body) as T }
const MONEY = ['ads.view', 'ads.campaigns.manage', 'ads.automation.manage', 'financials.adspend.view', 'financials.revenue.view', 'financials.view']
const day = (n: number) => { const d = new Date(Date.now() - n * 86_400_000); d.setUTCHours(0, 0, 0, 0); return d }

beforeAll(async () => {
  database = await formulaDatabase()
  const { default: routes } = await import('./advertising-today.routes.js')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { request.__rbacResolved = { isOwner: false, permissions: new Set(sees) } as never; void inside(async () => done()) })
  await app.register(routes, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() })
beforeEach(() => inside(async () => {
  for (const t of [db().adsAlertMark, db().adsAlertLimit, db().advertisingActionLog, db().campaignBidHistory, db().campaignAction, db().amazonAdsDailyPerformance, db().campaign] as Array<{ deleteMany: (a: object) => Promise<unknown> }>) await t.deleteMany({})
  sees = MONEY; vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  await db().campaign.create({ data: { id: 'c1', name: 'Lamp exact', type: 'SP', marketplace: 'IT', dailyBudget: 10, dailyBudgetCurrency: 'EUR', status: 'ENABLED', startDate: day(90), externalCampaignId: 'x1' } as never })
  for (const n of [1, 2, 3]) await db().amazonAdsDailyPerformance.create({ data: { profileId: 'p', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', currencyCode: 'EUR', date: day(n), entityType: 'CAMPAIGN', entityId: 'x1', localEntityId: 'c1', costMicros: 8_000_000n, clicks: 10, impressions: 900, sales7dCents: 0, orders7d: 0, reportRunId: 'r1', reportedAt: new Date() } as never })
}))
afterEach(() => vi.unstubAllEnvs())

describe('who may do what', () => {
  it.each([['GET', 'alerts'], ['GET', 'health'], ['GET', 'limits'], ['GET', 'questions'], ['GET', 'log'], ['GET', 'log-head'], ['GET', 'log.csv'], ['GET', 'runs'], ['GET', 'run'], ['GET', 'weeks'], ['GET', 'week']] as const)('%s %s asks for ads.view', (method, path) => { expect(permissionForRoute(method, `/api/advertising/today/${path}`)).toBe('ads.view') })
  it('a word about an alert or a question needs the right to change campaigns; the limits the right to change the automation', () => {
    for (const path of ['marks', 'notes', 'answers', 'ideas']) expect(permissionForRoute('POST', `/api/advertising/today/${path}`), path).toBe('ads.campaigns.manage')
    expect(permissionForRoute('PUT', '/api/advertising/today/limits')).toBe('ads.automation.manage')
  })
})

describe('the alerts', () => {
  const alerts = () => ask<AdsTodayAlerts>('GET', 'alerts?days=7'), mine = async () => (await alerts()).alerts.find((a) => a.trouble === 'no_sale')
  it('money without a sale is one alert, with what it cost and the line a repair would send', async () => {
    const a = (await mine())!
    expect(a).toMatchObject({ id: 'no_sale|c1|EUR', serious: true, market: 'IT', currency: 'EUR', moneyCents: 2400, facts: { cost: 2400, clicks: 30, orders: 0 }, mark: null })
    expect(a.choices[0]).toMatchObject({ repair: 'bids_low', lines: [{ id: 'c1', next: { unit: 'money', v: 2 } }] })
  })
  it('what a person said is kept, comes back with the alert, and can be taken back; it writes nothing else', async () => {
    const say = (state: string, more: object = {}) => ask('POST', 'marks', { state, ...more, items: [{ key: 'no_sale|c1|EUR', trouble: 'no_sale', title: 'Lamp: no sale', moneyCents: 2400, currency: 'EUR' }] })
    await say('quiet', { days: 7 })
    expect((await mine())!.mark?.state).toBe('quiet')
    expect((await alerts()).quiet).toMatchObject([{ key: 'no_sale|c1|EUR', title: 'Lamp: no sale', moneyCents: 2400 }])
    await say('open')
    expect([(await mine())!.mark, (await alerts()).quiet]).toEqual([null, []])
    expect(await inside(() => Promise.all([db().advertisingActionLog.count(), db().outboundSyncQueue.count()]))).toEqual([0, 0])
  })
  it('a quiet that is over is no quiet any more: the alert stands in the list again', async () => {
    await ask('POST', 'marks', { state: 'quiet', days: 1, items: [{ key: 'no_sale|c1|EUR' }] })
    await inside(() => db().adsAlertMark.updateMany({ data: { until: new Date(Date.now() - 1000) } }))
    expect((await mine())!.mark).toBeNull()
  })
  it('their own limit counts at the next look; a number equal to the one of Nexus is no wish of theirs', async () => {
    const put = (n: number | null, on = true) => ask<{ limits: AdsTodayLimit[] }>('PUT', 'limits', { limits: [{ trouble: 'no_sale', on, n }] })
    expect((await put(3000)).limits.find((l) => l.trouble === 'no_sale')).toEqual({ trouble: 'no_sale', on: true, n: 3000 })
    expect(await mine()).toBeUndefined()
    await put(1000)
    expect(await mine()).toBeDefined()
    expect((await inside(() => db().adsAlertLimit.findFirst()))?.number).toBeNull()
    await put(1000, false)
    expect(await mine()).toBeUndefined()
  })
  it('who may not see money sees that there is trouble, not what it costs', async () => {
    sees = ['ads.view']
    const a = (await mine())!
    expect([a.moneyCents, a.chart, a.choices, a.facts]).toEqual([null, null, [], { n: 1 }])
  })
  it('🔴 the order does not tell it either: the most money stands first only for who may see money', async () => {
    await inside(async () => {
      await db().campaign.create({ data: { id: 'b9', name: 'Lamp broad', type: 'SP', marketplace: 'IT', dailyBudget: 10, dailyBudgetCurrency: 'EUR', status: 'ENABLED', startDate: day(90), externalCampaignId: 'x9' } as never })
      const [one] = await db().amazonAdsDailyPerformance.findMany({ where: { entityId: 'x1' }, take: 1 }), { id: _, ...row } = one as unknown as Record<string, unknown> & { costMicros: bigint | number }
      for (const n of [1, 2, 3]) await db().amazonAdsDailyPerformance.create({ data: { ...row, date: day(n), entityId: 'x9', localEntityId: 'b9', costMicros: BigInt(row.costMicros) / 2n } as never })
    })
    const order = async () => (await alerts()).alerts.filter((a) => a.trouble === 'no_sale').map((a) => a.campaigns[0]?.id)
    expect(await order()).toEqual(['c1', 'b9'])
    sees = ['ads.view']; expect(await order()).toEqual(['b9', 'c1'])
  })
  it('the health: products, helpers, rules, each part on its own', async () => {
    const h = await ask<AdsTodayHealth>('GET', 'health')
    expect([h.unread, h.holds, h.helpers?.length, h.rules]).toEqual([[], [], 9, { steps: { OFF: 0, WATCH: 0, ASK: 0, AUTO: 0 }, looks: 0, failed: 0 }])
  })
  it('a rule on Auto whose own switch says "ask" is counted and shown on Ask me', async () => {
    await inside(() => db().automationRule.create({ data: { id: 'asks', name: 'Asks first', domain: 'advertising', trigger: 'KEYWORD_PERFORMANCE', conditions: [], actions: [{ type: 'budget', control: 'manual' }], enabled: true, dryRun: false, autonomyLevel: 'AUTO' } as never }))
    try {
      const h = await ask<AdsTodayHealth>('GET', 'health'); expect([h.rules!.steps, h.helpers!.find((x) => x.id === 'rules')?.step]).toEqual([{ OFF: 0, WATCH: 0, ASK: 1, AUTO: 0 }, 'ASK'])
      const k = await ask<{ kinds: Array<{ rules: Array<{ id: string; step: string }> }> }>('GET', 'kinds'); expect(k.kinds.flatMap((x) => x.rules).find((r) => r.id === 'asks')?.step).toBe('ASK')
    } finally { await inside(() => db().automationRule.deleteMany({ where: { id: 'asks' } })) }
  })
})

describe('the change log', () => {
  const change = (o: object) => inside(() => db().campaignBidHistory.create({ data: { campaignId: 'c1', entityType: 'CAMPAIGN', entityId: 'c1', field: 'dailyBudget', oldValue: '10', newValue: '12', changedAt: new Date(), changedBy: 'user:u-1', ...o } as never }))
  it('one list of both shops; the hourly plans are counted beside it, and shown when they are asked for', async () => {
    await change({}); await change({ changedBy: 'automation:rank-defend-s1', field: 'bid', entityType: 'AD_TARGET', entityId: 't1' })
    await inside(() => db().campaignAction.create({ data: { channel: 'EBAY', actionType: 'set_campaign_budget', entityType: 'CAMPAIGN', entityId: 'e', payloadBefore: { dailyBudgetCents: 700 }, payloadAfter: { dailyBudgetCents: 900 }, channelResponseStatus: 'SUCCESS', userId: 'user:u-1' } as never }))
    const l = await ask<AdsTodayLog>('GET', 'log'), h = await ask<AdsTodayLogHead>('GET', 'log-head')
    expect([l.total, l.unread, new Set(l.items.map((x) => x.channel)), h.hourly, h.makers.plan]).toEqual([2, [], new Set(['amazon', 'ebay']), 1, 0])
    expect(l.items.find((x) => x.channel === 'amazon')).toMatchObject({ maker: 'you', what: 'budget', before: '1000', after: '1200', unit: 'money', campaign: { id: 'c1' } })
    expect((await ask<AdsTodayLog>('GET', 'log?hourly=1')).total).toBe(3)
  })
  it('🔴 the list and the tiles beside it are one read, whatever a person may see', async () => {
    for (const rights of [MONEY, ['financials.adspend.view', 'financials.costs.view'], ['financials.adspend.view'], []]) {
      sees = rights; read.length = 0
      await ask('GET', 'log'); await ask('GET', 'log-head')
      expect([read.length, new Set(read).size]).toEqual([2, 1])
    }
  })
  it('filters, searches and turns the pages over all of them', async () => {
    for (let i = 0; i < 12; i++) await change({ changedAt: new Date(Date.now() - i * 60_000), reason: i === 11 ? 'Too few buyers' : null })
    const first = await ask<AdsTodayLog>('GET', 'log?per=10'), second = await ask<AdsTodayLog>('GET', 'log?per=10&page=2')
    expect([first.total, first.items.length, second.items.length]).toEqual([12, 10, 2])
    expect((await ask<AdsTodayLog>('GET', 'log?per=10&q=few%20buyers')).total).toBe(1)
    // A card on AI Advertising asks for the last 5, of up to 200 makers with long numbers.
    expect([(await ask<AdsTodayLog>('GET', 'log?per=5')).items.length, (await ask<AdsTodayLog>('GET', `log?per=5&by=${Array.from({ length: 200 }, (_, i) => `11111111-2222-4333-8444-${String(i).padStart(12, '0')}`).join(',')}`)).total]).toEqual([5, 0])
    expect([(await ask<AdsTodayLog>('GET', 'log?what=bid')).total, (await ask<AdsTodayLog>('GET', 'log?campaign=c1&maker=you')).total, (await ask<AdsTodayLog>('GET', 'log?noreason=1')).total, (await ask<AdsTodayLog>('GET', 'log?channels=ebay')).total]).toEqual([0, 12, 11, 0])
  })
  it('the file has all lines of the choice, with money as people write it', async () => {
    for (let i = 0; i < 12; i++) await change({ changedAt: new Date(Date.now() - i * 60_000) })
    const lines = (await ask<string>('GET', 'log.csv?per=10')).trim().split('\r\n')
    expect([lines.length, lines[0]!.includes('at the shop'), lines[1]!.includes(',10.00,12.00,money,EUR')]).toEqual([13, true, true])
  })
  it('🔴 "who switched this on?": the switch, the limits and the stops say what, and from what to what', async () => {
    const at = new Date(), log = (o: object) => inside(() => db().advertisingActionLog.create({ data: { userId: 'user:u-1', payloadBefore: {}, payloadAfter: {}, amazonResponseStatus: 'SUCCESS', createdAt: at, ...o } as never })), of = (l: AdsTodayLog) => l.items.map((x) => [x.name, x.what, x.before, x.after, x.market, x.currency, x.went]).sort()
    await log({ actionType: 'set_automation_level', entityType: 'ADS_DIAL', entityId: 'ads-dial', payloadBefore: { autonomy: 'SUGGEST' }, payloadAfter: { autonomy: 'AUTO' }, evidence: { metric: 'operator_autonomy', note: 'ads dial SUGGEST → AUTO' } })
    await inside(async () => {
      await db().marketplace.upsert({ where: { id: 'm-it' }, create: { id: 'm-it', channel: 'AMAZON', code: 'IT', name: 'Italy', region: 'EU', currency: 'EUR', language: 'it' } as never, update: {} })
      await db().adsStrategyVersion.create({ data: { strategyId: 's1', channel: 'AMAZON', market: 'IT', level: 'MARKET', scopeId: '*', version: 2, op: 'set', changes: [{ field: 'maxBidCents', label: 'Highest bid (cents)', from: 70, to: 90 }], direction: 'raise', via: 'web', actor: 'user:u-1', createdAt: at } as never })
    })
    const all = [['Amazon', 'rule_switch', 'Ask me', 'Auto', null, null, 'nexus'], ['Italy: highest bid', 'limit', '70', '90', 'IT', 'EUR', 'nexus']]
    expect(of(await ask<AdsTodayLog>('GET', 'log'))).toEqual(all)
    sees = ['ads.view']
    expect(of(await ask<AdsTodayLog>('GET', 'log'))).toEqual([all[0], ['Italy: highest bid', 'limit', null, null, 'IT', 'EUR', 'nexus']])
    await inside(() => db().adsStrategyVersion.deleteMany({}))
  })
  it('🔴 a bid that was stopped before it was sent names its campaign, its market and its money; an aim of an automatic campaign has a word', async () => {
    await inside(async () => {
      await db().adGroup.create({ data: { id: 'g1', campaignId: 'c1', name: 'Group', defaultBidCents: 50, targetingType: 'AUTO', status: 'ENABLED' } as never })
      await db().adTarget.create({ data: { id: 't1', adGroupId: 'g1', kind: 'AUTO', expressionType: 'AUTO', expressionValue: 'QUERY_BROAD_REL_MATCHES', bidCents: 76, status: 'ENABLED' } as never })
      await db().advertisingActionLog.create({ data: { userId: 'user:u-1', actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: 't1', payloadBefore: { bidCents: 76 }, payloadAfter: { bidCents: 33 }, amazonResponseStatus: 'CANCELLED', evidence: { stopped: { at: new Date().toISOString(), by: 'user:u-1' } } } as never })
    })
    const [x] = (await ask<AdsTodayLog>('GET', 'log')).items
    expect(x).toMatchObject({ name: 'Loose match', what: 'bid', campaign: { id: 'c1', name: 'Lamp exact' }, market: 'IT', currency: 'EUR', before: '76', after: '33', went: 'stopped' })
  })
  it('🔴 the cost of a product: which one and from what to what, and only for who may see costs', async () => {
    await inside(() => db().campaignAction.create({ data: { channel: 'EBAY', actionType: 'set_product_cost', entityType: 'LISTING', entityId: '900', payloadBefore: { costs: { 'LAMP-1': '6.64' } }, payloadAfter: { costEur: 12.34, _mode: 'local' }, channelResponseStatus: 'SUCCESS', createdAt: new Date() } as never }))
    const cost = async () => (await ask<AdsTodayLog>('GET', 'log')).items.map((x) => [x.name, x.what, x.unit, x.before, x.after])
    expect(await cost()).toEqual([['900', 'cost', 'money', '664', '1234']])
    sees = MONEY.filter((p) => p !== 'financials.view'); expect(await cost()).toEqual([['900', 'cost', 'money', null, null]])
    sees = [...sees, 'financials.costs.view']; expect(await cost()).toEqual([['900', 'cost', 'money', '664', '1234']])
  })
  it('a note of a day before stands on its day, with its first line as its name', async () => {
    const on = day(3).toISOString().slice(0, 10)
    await ask('POST', 'notes', { note: 'New photos', words: 'For the red ones', day: on })
    const [n] = (await ask<AdsTodayLog>('GET', 'log')).items
    expect([n!.went, n!.name, n!.at.slice(0, 10), n!.back.can]).toEqual(['note', 'New photos\nFor the red ones', on, 'no'])
    await ask('POST', 'notes', { note: '  ' }, 400)
  })
  it('who may not see money sees no reason and no numbers a change rests on, and reads that there is a reason', async () => {
    await change({ reason: 'It cost 24 and sold nothing' })
    const { REASON_HIDDEN } = await import('../services/advertising/today/log.js'), owner = (await ask<AdsTodayLogHead>('GET', 'log-head')).withReason; expect(owner.n).toBeGreaterThan(0)
    sees = ['ads.view']
    const [x] = (await ask<AdsTodayLog>('GET', 'log')).items
    expect([x!.why, x!.evidence]).toEqual([REASON_HIDDEN, null]); expect(REASON_HIDDEN).not.toMatch(/\d/)
    expect((await ask<AdsTodayLogHead>('GET', 'log-head')).withReason).toEqual(owner)
  })
  it('🔴 a part that could not be read: the list says so, and no file is made that would look whole', async () => {
    await change({})
    // The table is away for a moment: the read of what became of the changes fails, the others do not.
    await database.db.query('ALTER TABLE "AdMutation" RENAME TO "AdMutationAway"')
    try {
      const l = await ask<AdsTodayLog>('GET', 'log'), h = await ask<AdsTodayLogHead>('GET', 'log-head')
      expect([l.total, l.unread, h.unread]).toEqual([1, [ADS_TODAY_FATE], [ADS_TODAY_FATE]])
      const f = await app.inject({ method: 'GET', url: '/api/advertising/today/log.csv' }); expect([f.statusCode, f.json().error]).toEqual([503, expect.stringContaining('could not be read')])
    } finally { await database.db.query('ALTER TABLE "AdMutationAway" RENAME TO "AdMutation"') }
    expect((await app.inject({ method: 'GET', url: '/api/advertising/today/log.csv' })).statusCode).toBe(200)
  })
  it('🔴 a budget or a rate that somebody changed at eBay itself: that it changed, not from what to what, in the list and in the file', async () => {
    const at = new Date(), said = (actionType: string, payloadAfter: object) => db().campaignAction.create({ data: { channel: 'EBAY', actionType, entityType: 'CAMPAIGN', entityId: 'e-9', payloadBefore: {}, payloadAfter, channelResponseStatus: 'SUCCESS', createdAt: at } as never })
    await inside(async () => {
      const seller = await db().channelConnection.create({ data: { channelType: 'EBAY', isActive: true, isPrimary: true, externalAccountId: 'SELLER' } as never })
      await db().ebayCampaign.create({ data: { id: 'eb9', channelConnectionId: seller.id, externalCampaignId: 'e-9', name: 'Lamps', marketplace: 'EBAY_IT', status: 'RUNNING', fundingStrategy: 'COST_PER_SALE', fundingModel: 'COST_PER_SALE', dailyBudget: '6.00', startDate: day(9) } as never })
      await db().ebayAd.create({ data: { campaignId: 'eb9', marketplace: 'EBAY_IT', externalAdId: 'a-1', listingId: '900', bidPercentage: '5.50', status: 'ACTIVE' } as never })
      await said('set_campaign_budget', { dailyBudgetCents: 725 }); await said('bulk_update_ad_rates', { rates: { 900: 7.5, 901: 4 } })
    })
    const there = async () => (await ask<AdsTodayLog>('GET', 'log?maker=shop')).items.map((x) => [x.what, x.before, x.after]).sort()
    const file = async () => (await app.inject({ method: 'GET', url: '/api/advertising/today/log.csv?maker=shop' })).body
    expect(await there()).toEqual([['budget', '725', '600'], ['listings_out', 'ad', 'gone'], ['rate', '7.5', '5.5']]); expect(withoutTimes(await file())).toContain('7.25,6.00')
    sees = ['ads.view']
    expect(await there()).toEqual([['budget', null, null], ['listings_out', 'ad', 'gone'], ['rate', null, null]]); expect(withoutTimes(await file())).not.toMatch(/7\.25|6\.00|7\.5|5\.5/)
    await inside(async () => { await db().ebayCampaign.deleteMany({}); await db().channelConnection.deleteMany({}) })
  })
  it('🔴 a question about an ad rate of eBay: who may not see money reads that a rule asks, no rate', async () => {
    await inside(() => db().ebayAdsProposal.create({ data: { kind: 'adjust_ad_rate', status: 'PENDING', entityRef: { listingId: '900' }, proposedAction: { from: 8.3, to: 7.5 }, reasoning: { breakEven: 11 }, proposedKey: 'k900' } as never }))
    const one = async () => { const [x] = (await ask<AdsTodayAsks>('GET', 'questions?from=ebay')).items; return [x!.does, x!.now, x!.next, x!.goal] }
    expect(await one()).toEqual(['rate', { unit: 'percent', v: 8.3 }, { unit: 'percent', v: 7.5 }, { pct: 11, from: 'rule' }])
    sees = ['ads.view']; expect(await one()).toEqual(['rate', null, null, null])
    await inside(() => db().ebayAdsProposal.deleteMany({}))
  })
  it('🔴 no to a question of eBay needs the right of its rules; without it the question goes on waiting', async () => {
    const { id } = await inside(() => db().ebayAdsProposal.create({ data: { kind: 'adjust_ad_rate', status: 'PENDING', entityRef: { listingId: '900' }, proposedAction: { from: 8, to: 7 }, reasoning: {}, proposedKey: 'k1' } as never }))
    const no = async () => (await ask<{ results: Array<{ ok: boolean; error?: string }> }>('POST', 'answers', { say: 'no', items: [{ from: 'ebay', ref: id }] })).results[0]!, status = async () => (await inside(() => db().ebayAdsProposal.findUnique({ where: { id } })))!.status
    sees = MONEY.filter((p) => p !== 'ads.automation.manage'); expect([(await no()).ok, await status()]).toEqual([false, 'PENDING'])
    sees = MONEY; expect([(await no()).ok, await status()]).toEqual([true, 'REJECTED'])
    await inside(() => db().ebayAdsProposal.deleteMany({}))
  })
  it('🔴 a yes to an idea whose number moved: who may not see money hears that it moved, and no amount', async () => {
    await inside(async () => {
      await db().adGroup.create({ data: { id: 'g7', campaignId: 'c1', name: 'Group', defaultBidCents: 50, status: 'ENABLED' } as never })
      await db().adTarget.create({ data: { id: 't7', adGroupId: 'g7', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: 'red lamp', bidCents: 157, status: 'ENABLED' } as never })
    })
    const yes = async () => (await ask<{ results: Array<{ ok: boolean; error: string; changed: { now: number | null; next: number | null } }> }>('POST', 'ideas', { ideas: [{ id: 'bid:t7', kind: 'bid', payload: { changes: [{ targetId: 't7', proposedBidCents: 42 }] }, shown: { now: 35, next: 42 } }] })).results[0]!
    const all = await yes(); expect([all.ok, all.changed.now, all.changed.next, all.error]).toEqual([false, 157, 42, expect.stringContaining('1.57')])
    sees = ['ads.view', 'ads.campaigns.manage']
    const no = await yes(); expect([no.ok, no.changed.now, no.changed.next]).toEqual([false, null, null]); expect(no.error).not.toMatch(/\d/)
  })
  it('looks and weeks answer, and a week that was never counted says so', async () => {
    expect((await ask<{ runs: AdsTodayRun[] }>('GET', 'runs')).runs).toEqual([])
    await ask('GET', 'run?id=amazon:none', undefined, 404)
    const { weeks } = await ask<{ weeks: AdsTodayWeek[] }>('GET', 'weeks')
    expect([weeks.length, weeks.at(-1)!.amazon, weeks.at(-1)!.readAt]).toEqual([12, 'not_counted', null])
    await ask('POST', 'marks', { state: 'read', items: [{ key: `week:${weeks[1]!.monday}` }] })
    expect((await ask<{ weeks: AdsTodayWeek[] }>('GET', 'weeks')).weeks.map((w) => !!w.readAt)).toEqual(weeks.map((_, i) => i === 1))
    sees = ['ads.view']
    await ask('GET', `week?monday=${weeks[0]!.monday}`, undefined, 403)
  })
})
