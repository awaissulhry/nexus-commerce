/**
 * What a person without the right to see money gets from the Overview, Suggestions, Alerts & health, the Change log, the Budget Manager,
 * Rank & share, the makers, Analytics, the Ads settings, Products, What works, the Calendar, the Control room, the goals and the Brain: real requests on PostgreSQL (PGlite, production schema), business
 * profiles ON, with the hooks of the server. How an answer is looked at: ../test-support/ads-money-rights.ts. The lists have their own
 * test (ads-money-rights.vitest.test.ts).
 *
 * Every GET of these route files stands in the list below; a new one fails until it is written there. And every key of money in the
 * shared types is one that the shared list or the list of its route takes out. Values are made up.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES } from '@nexus/shared/permissions'
import { financialFilterHook } from '../lib/auth/field-filter.js'
import { RESTRICTED_FIELDS } from '../lib/auth/financial-fields.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { installAdsSavesForReader } from '../services/advertising/saves-for-reader.js'
import { ago, asker, fillMoneyWorld, moneySeen, NOBODY, NOW, OWNER, PRICE, reads, SPEND, walk, type Allowed, type Says } from '../test-support/ads-money-rights.js'
import { fillMorePages } from '../test-support/ads-money-rights-more.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return { addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, readinessQueue: queue, agentPlanQueue: null, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, getQueueStats: vi.fn(async () => ({})), getRedisRuntimeStatus: () => ({ configured: false, status: 'not-initialized' }), resolveRedisTarget: vi.fn(), redis: { connection: { get: async () => null, set: async () => 'OK', scan: async () => ['0', []], del: async () => 0 } } }
})
// Every request reads by itself: an answer that was kept for the owner is no proof for anybody else.
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
vi.mock('../services/advertising/today/shared-read.js', () => ({ sharedRead: async (_k: string, _s: number, work: () => Promise<unknown>) => work() }))

const FILES = ['overview', 'money-pages', 'today', 'waste', 'rank-share', 'makers', 'insight', 'settings', 'calendar', 'products', 'works', 'room', 'ai', 'brain'] as const
const READS: Record<string, Array<[Says, string]>> = {
  '/advertising/overview/today': [['money', '']],
  '/advertising/overview/movers': [['closed', ''], ['closed', '?by=keywords']],
  '/advertising/overview/profit': [['money', '']],
  '/advertising/overview/days': [['money', ''], ['money', '?sort=units']],
  '/advertising/overview/places': [['money', '']],
  '/advertising/overview/flags': [['none', '']],
  '/advertising/overview/product': [['money', '?id=lamp']],
  '/advertising/overview/gaps': [['none', '']],
  '/advertising/overview/gaps/:id': [['none', 'no_ad'], ['money', 'cost'], ['none', 'match'], ['none', 'rules']],
  '/advertising/overview/export': [['money', '?what=page'], ['money', '?what=table&by=product'], ['money', '?what=table&by=campaign'], ['money', '?what=table&by=market'], ['money', '?what=table&by=day']],
  '/advertising/money-pages/month': [['money', ''], ['money', '?month=2026-02']],
  '/advertising/money-pages/month/past': [['money', '?place=amazon-IT']],
  '/advertising/money-pages/month/next-look': [['money', '']],
  '/advertising/money-pages/month/limits': [['money', '']],
  '/advertising/money-pages/pay-less': [['none', '?lessPct=20&at=words:top']],
  '/advertising/money-pages/pools': [['money', '']],
  '/advertising/money-pages/pools/look': [['money', '?key=a:pool']],
  '/advertising/money-pages/pools/history': [['none', '?key=a:pool']],
  '/advertising/today/questions': [['money', '?from=rule'], ['money', '?from=rule&view=you'], ['money', '?from=goal'], ['money', '?from=idea'], ['money', '?from=ebay'], ['none', '?from=asked']],
  '/advertising/today/kinds': [['none', '']],
  '/advertising/today/judge': [['none', '']],
  '/advertising/today/alerts': [['money', ''], ['money', '?days=30']],
  '/advertising/today/health': [['none', '']],
  '/advertising/today/limits': [['none', '']],
  '/advertising/today/log': [['money', '?per=200&hourly=1']],
  '/advertising/today/log-head': [['none', '']],
  '/advertising/today/log.csv': [['money', '']],
  '/advertising/today/runs': [['none', '']],
  '/advertising/today/run': [['none', '?id=amazon:none']],
  '/advertising/today/weeks': [['none', '']],
  '/advertising/today/week': [['closed', '?monday=2026-03-09']],
  '/advertising/waste/protected-words': [['none', '']],
  '/advertising/rank-share/weeks': [['money', '?market=IT']],
  '/advertising/rank-share/term': [['money', '?market=IT&q=warm%20lamp']],
  '/advertising/rank-share/words': [['none', '?market=IT']],
  '/advertising/rank-share/markets': [['none', '']],
  '/advertising/rank-share/rules': [['none', '']],
  '/advertising/makers/drafts': [['none', '']],
  '/advertising/makers/drafts/:id': [['none', 'nothing']],
  '/advertising/makers/earns': [['money', '?market=IT&products=lamp-s,cup']],
  '/advertising/makers/starts': [['none', '']],
  '/advertising/makers/starts/key/:key': [['none', 'nothing']],
  '/advertising/makers/starts/:id': [['none', 'start']],
  '/advertising/insight/market': [['money', '']],
  '/advertising/insight/search': [['money', '?market=IT&word=warm%20lamp']],
  '/advertising/insight/hours': [['money', '?market=IT']],
  '/advertising/insight/clashes': [['money', '']],
  '/advertising/ads-settings/limits': [['money', '']],
  '/advertising/ads-settings/older-limit': [['money', '?market=IT&max=8123'], ['none', '?market=DE']],
  '/advertising/ads-settings/connections': [['none', '']],
  '/advertising/ads-settings/trust': [['none', '']],
  '/advertising/calendar': [['none', '?from=2026-02-01&to=2026-06-30']],
  '/advertising/products/board': [['money', '']],
  '/advertising/products/costs': [['money', ''], ['money', '?product=lamp']],
  '/advertising/products/plan': [['none', '?id=lamp']],
  '/advertising/products/money': [['money', '?id=lamp']],
  '/advertising/products/stock': [['none', '?id=lamp']],
  '/advertising/products/why': [['none', '?id=lamp']],
  '/advertising/products/sizes': [['none', '?id=lamp']],
  '/advertising/products/words': [['money', '?id=lamp&market=IT']],
  '/advertising/products/history': [['money', '?id=lamp&from=2026-02-01&to=2026-03-20']],
  '/advertising/works': [['none', ''], ['none', '?days=90&markets=IT']],
  '/advertising/room/helpers': [['money', '']],
  '/advertising/room/campaigns': [['none', '']],
  '/advertising/room/next': [['none', '']],
  '/advertising/room/helper': [['money', '?id=rule:r-bid'], ['none', '?id=engine:budget-enforce']],
  '/advertising/ai-goals/summary': [['none', '?marketplace=IT']],
  '/advertising/ai-goals/page': [['money', '?from=2026-02-18&to=2026-03-19']],
  '/advertising/ai-goals/archived': [['none', '']],
  '/advertising/ai-goals/suggest': [['money', '?asins=B0LAMP0001&marketplace=IT']],
  '/advertising/ai-goals/:id': [['none', 'nothing'], ['money', 'lamps']],
  '/advertising/ai-decisions': [['money', '']],
  '/advertising/ai-decisions/mutes': [['none', '']],
  '/advertising/recommendations-muted': [['none', '']],
  '/advertising/automation/brain/page': [['none', ''], ['none', '?markets=IT']],
  '/advertising/automation/brain/view/:view': ['map', 'clashes', 'setup', 'money', 'terms', 'state', 'hours', 'negatives', 'harvest', 'report', 'structure', 'bidding', 'retire', 'proof'].map((v) => ['none', `${v}?market=IT&productId=lamp`]),
  '/advertising/automation/brain/bid-brain/:view': [['none', 'why?market=IT'], ['none', 'diff?market=IT'], ['none', 'hour-factors?market=IT'], ['none', 'calibration?market=IT']],
}
/** Reads of these files that the lists' own test asks (ads-money-rights.vitest.test.ts). */
const ELSEWHERE = /^\/advertising\/(money-pages\/(budgets|runs-out|schedules|places|rules)|waste\/(rows|row|stopped|history|waiting|rules|word|words))(\/|$)/
const ALLOWED: Allowed = [...PRICE,
  // The price and the tax of a country are no secret, so the price without its tax is none.
  ...['/advertising/products/board', '/advertising/products/money'].flatMap((route): Array<[string, string, string]> => ['netCents', 'taxCents'].map((k) => [route, `piece.${k}`, 'the price in the shop without the tax of the country'])),
  ['/advertising/recommendations-muted', 'counts.bid', 'how many ideas there are about bids'], ['/advertising/recommendations-muted', 'counts.budget', 'how many ideas there are about budgets'],
  ['/advertising/recommendations-muted', 'potentialMonthlyImpactCents', 'always 0 for who may not see it, whatever it is'],
  ['/advertising/recommendations-muted', 'defaults.minSpendCents', 'the threshold a search starts with, the same for everybody'],
  ['/advertising/automation/brain/view/:view', 'weekend.cpc', 'the weekend against the weekdays: a ratio'],
  ['/advertising/today/log-head', 'makers.budget', 'how many changes a budget schedule made']]
const own = (x: object, k: string) => Object.prototype.hasOwnProperty.call(x, k)

const A = 'ads_money_rights_overview'
let app: FastifyInstance, who = OWNER
const found: string[] = [], ask = asker(() => app, (p) => { who = p }), inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, work)
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  database = await formulaDatabase()
  await database.db.query(`SET TIME ZONE 'UTC'`)
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); vi.stubEnv('NEXUS_WASTE_FACTS_TTL_MS', '0'); vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '1')
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
  await inside(async () => {
    await fillMoneyWorld(database.client); await fillMorePages(database.client)
    await (database.client as any).adsAlertMark.create({ data: { key: 'no_sale|gone|EUR', state: 'quiet', until: ago(-3), markedBy: 'user:u1', trouble: 'no_sale', title: 'Gone: no sale', moneyCents: 47_701, currency: 'EUR' } })
  })
  app = Fastify()
  app.addHook('onRoute', (r) => { if (r.method === 'GET') found.push(r.url.replace(/^\/api/, '')) })
  app.addHook('onRequest', (request, _reply, done) => { (request as any).__rbacResolved = who; (request as any).authUser = { id: 'u1', roleKeys: [], permissionsVersion: 1 }; void inside(async () => done()) })
  app.addHook('preSerialization', financialFilterHook); installAdsSavesForReader(app)
  for (const f of FILES) await app.register((await import(/* @vite-ignore */ `./advertising-${f}.routes.js`)).default, { prefix: '/api' })
  await app.ready()
  // The drawer of an engine asks the list of all jobs. The server reads it at the start; here the first question would wait until each job is translated.
  await import('../jobs/cron-registry.js')
}, 300_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

describe('every read of these pages', () => {
  it('stands in the list of this test, and asks at least for the right to see ads', () => {
    expect([...new Set(found)].filter((r) => !ELSEWHERE.test(r)).sort()).toEqual(Object.keys(READS).sort())
    for (const r of reads(READS)) expect([r.route, [FEATURES.adsView, FEATURES.adsExport]]).toEqual([r.route, expect.arrayContaining([permissionForRoute('GET', `/api${r.url.split('?')[0]}`)])])
  })
  it.each(reads(READS))('$url: $says', async (a) => expect(await moneySeen(ask, a, ALLOWED)).toEqual([]))
})

describe('the bids that a limit of the person holds ("Pay less")', () => {
  it('how many they are stays, at which amount and how much more it can cost do not', async () => {
    const c = (database.client as any).campaign, limit = (maxBidCents: number | null) => inside(() => c.update({ where: { id: 'words' }, data: { maxBidCents } })), url = '/advertising/money-pages/pay-less?lessPct=20&at=words:top'
    await limit(2011); const all = await ask(url, OWNER), no = await ask(url, NOBODY); await limit(null)
    expect((all.json as any).lines[0].stay.high).toMatchObject({ bids: expect.any(Number), atCents: 2011 }); expect((no.json as any).lines[0].stay.high).toEqual({ bids: (all.json as any).lines[0].stay.high.bids }); expect(no.body).not.toMatch(/2011|atCents|moreCents/)
  })
})

describe('a goal and its plan', () => {
  it('🔴 the highest bid of the plan and the ACoS of the goals are only for who may see the money of the ads', async () => {
    const all = await ask('/advertising/ai-goals/lamps', OWNER); expect(all.body).toMatch(/"maxBidCents":5417/)
    const no = await ask('/advertising/ai-goals/lamps', NOBODY); expect([no.status, /5417|"maxBidCents"/.test(no.body)]).toEqual([200, false])
    const key = (body: unknown) => { let n = 0; walk(body, (k, v) => { if (k === 'acosPct' && v != null) n++ }); return n }
    expect(key((await ask('/advertising/ai-goals/summary?marketplace=IT', NOBODY)).json)).toBe(0)
  })
})

describe('an amount that is not in cents', () => {
  it('the budget of tomorrow is in the plan of a day, and only who may see money reads it', async () => {
    const change = async (as: typeof OWNER) => ((await ask('/advertising/room/next', as)).json as { lines: Array<{ name: string; change: { how: string; value: number } | null }> }).lines.filter((l) => l.name === 'Test day').map((l) => l.change)
    expect(await change(OWNER)).toContainEqual({ how: 'set', value: 389.41 }); expect(await change(SPEND)).toEqual(await change(OWNER))
    expect((await ask('/advertising/room/next', NOBODY)).body).not.toContain('389'); expect(await change(NOBODY)).toHaveLength((await change(OWNER)).length)
  })
})

describe('the names of money', () => {
  const shared = (name: string) => readFileSync(fileURLToPath(new URL(`../../../../packages/shared/${name}.ts`, import.meta.url)), 'utf8')
  it.each([
    ['ads-overview', 'overview', 'ADS_OVERVIEW_MONEY'], ['ads-today', 'today', 'ADS_TODAY_MONEY'], ['ads-manager', 'manager', 'ADS_MANAGER_MONEY'], ['ads-one', 'one', 'ADS_ONE_MONEY'], ['ads-places', 'places', 'ADS_PLACES_MONEY'],
  ])('%s: each of them is taken out', async (types, file, list) => {
    const extra = (await import(/* @vite-ignore */ `./advertising-${file}.routes.js`))[list] as Record<string, string>
    const keys = [...new Set([...shared(types).matchAll(/\b(\w+(?:Cents|Micros)|acos|roas|tacos|acosPct|marginPct|earnsPct|losesOverPct)\??:/g)].map((m) => m[1]!))]
    expect(keys.length).toBeGreaterThan(0); expect(keys.filter((k) => !own(RESTRICTED_FIELDS, k) && !own(extra, k) && !PRICE.some(([, p]) => p === k))).toEqual([])
  })
})

describe('who may see ad spend, and no other money', () => {
  it('sees what the ads cost and sold, in the questions, the alerts and the change log too', async () => {
    const q = (await ask('/advertising/today/questions?from=rule', SPEND)).json as any, a = (await ask('/advertising/today/alerts', SPEND)).json as any, l = (await ask('/advertising/today/log', SPEND)).json as any
    expect(q.items.find((x: any) => x.id === 'rule:s1')).toMatchObject({ now: { unit: 'money', v: 3_719 }, next: { unit: 'money', v: 2_975 }, numbers: { spendCents: expect.any(Number) } })
    expect(a.alerts.find((x: any) => x.trouble === 'too_expensive')?.moneyCents).toBeGreaterThan(0); expect(l.items.some((x: any) => x.unit === 'money' && x.before != null)).toBe(true)
  })
  it('sees no profit and no cost of a product', async () => {
    const p = (await ask('/advertising/overview/profit', SPEND)).json as any, e = (await ask('/advertising/makers/earns?market=IT&products=lamp-s', SPEND)).json, seen: string[] = []
    for (const x of [p, e]) walk(x, (k, v) => { if (v != null && /^(profit|earns|sold|gross|productCost|fees)/i.test(k)) seen.push(k) })
    expect(seen).toEqual([])
  })
})
