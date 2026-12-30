/**
 * What a person without the right to see money gets from the lists of the ads (Ad Manager, one campaign, Bids, Keyword harvest, hourly
 * plans, Budgets, Placements, the rule maker, the bar on top) and from the reads of changes: real requests on PostgreSQL (PGlite,
 * production schema), business profiles ON, with the hooks of the server. Two people: one who sees no money, one who sees ad spend and
 * nothing of what a sale leaves. How an answer is looked at: ../test-support/ads-money-rights.ts.
 *
 * Every GET of these route files stands in the list below; a new one fails until it is written there. Values are made up.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS, SYSTEM_ROLES } from '@nexus/shared/permissions'
import { financialFilterHook } from '../lib/auth/field-filter.js'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { installAdsSavesForReader } from '../services/advertising/saves-for-reader.js'
import { patchOf } from '../../../web/src/lib/testing/patched.js'
import { asker, fillMoneyWorld, moneySeen, NOBODY, NOW, OWNER, PRICE, reads, SPEND, type Allowed, type Asked, type Says } from '../test-support/ads-money-rights.js'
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

const FILES = ['manager', 'one', 'places', 'place-picks', 'bids', 'bid-rules', 'harvest', 'hourly-plans', 'rule-maker', 'money-pages', 'waste', 'top-bar', 'press', 'tax-switch'] as const
const READS: Record<string, Array<[Says, string]>> = {
  '/advertising/money-pages/budgets': [['money', '']],
  '/advertising/money-pages/runs-out': [['none', '']],
  '/advertising/money-pages/schedules/:id/effect': [['none', 'plan']],
  '/advertising/money-pages/schedules/:id/history': [['none', 'plan']],
  '/advertising/money-pages/places': [['money', '']],
  '/advertising/money-pages/places/:id/days': [['money', 'words']],
  '/advertising/money-pages/pay-less': [['none', '?lessPct=20&at=words:top']],
  '/advertising/money-pages/rules/:kind': [['none', 'budget'], ['none', 'placement']],
  '/advertising/money-pages/rules/:kind/:id/days': [['none', 'budget~r-budget']],
  '/advertising/waste/rows': [['money', '?show=all&pageSize=200'], ['money', '?show=all&sort=-spend']],
  '/advertising/waste/rows/ids': [['none', '?show=all']],
  '/advertising/waste/stopped': [['money', '']],
  '/advertising/waste/row/:id': [['money', 'kw:t-words']],
  '/advertising/waste/history': [['none', '']],
  '/advertising/waste/waiting/:approvalId': [['none', 'ask-pause']],
  '/advertising/waste/rules': [['none', '']],
  '/advertising/waste/rules/starters': [['none', '']],
  '/advertising/waste/rules/:id/history': [['none', 'r-waste']],
  '/advertising/top-bar': [['none', '']],
  '/advertising/automation/tax-out': [['none', '']],
  // Shares and rates in percent, no amounts: who sees which of them stands in advertising-tax-switch.routes.vitest.test.ts.
  '/advertising/automation/tax-out/:shop/look': [['none', 'amazon'], ['none', 'ebay']],
  '/advertising/one/campaign/:id': [['money', 'words']],
  '/advertising/one/portfolio/:id': [['money', 'PF-1']],
  '/advertising/one/group/:id': [['money', 'g-words']],
  '/advertising/one/campaign/:id/about': [['none', 'words']],
  '/advertising/one/portfolio/:id/about': [['none', 'PF-1']],
  '/advertising/one/portfolio/:id/products': [['money', 'PF-1']],
  '/advertising/one/blocked': [['none', '?campaign=words']],
  '/advertising/one/automation': [['none', '?campaign=words']],
  '/advertising/one/history': [['none', '?campaign=words']],
  '/advertising/manager/lines': [['money', '?level=campaigns'], ['money', '?level=products'], ['money', '?level=keywords'], ['money', '?level=searches']],
  '/advertising/manager/compare': [['none', '?level=campaigns&keys=words']],
  '/advertising/manager/tabs': [['none', '']],
  '/advertising/manager/choices': [['none', '']],
  '/advertising/places': [['money', '']],
  '/advertising/places/summary': [['money', '']],
  '/advertising/hourly-plans/board': [['none', '']],
  '/advertising/hourly-plans/without': [['money', '']],
  '/advertising/rank-schedule-groups/:id/versions': [['none', 'nothing']],
  '/advertising/rule-maker/places': [['none', '']],
  '/advertising/waste/words': [['money', '?show=all']],
  '/advertising/waste/words/ids': [['none', '?show=all']],
  '/advertising/waste/word/:id': [['money', 'word:IT%7Ccold%20lamp']],
  '/advertising/bids': [['money', '?market=IT']],
  '/advertising/bids/suggested': [['none', '?campaignId=words']],
  '/advertising/bids/clashes': [['none', '']],
  '/advertising/bids/:targetId/days': [['money', 't-words']],
  '/advertising/bids/cursor': [['none', '']],
  '/advertising/bid-rules': [['none', ''], ['none', '?market=IT&family=bid']],
  '/advertising/bid-rules/:id/history': [['money', 'r-bid']],
  '/advertising/bid-rules/:id/days': [['none', 'r-bid']],
  '/advertising/harvest/candidates': [['none', '?market=IT']],
  '/advertising/harvest/destinations': [['none', '?market=IT&productId=cup']],
  '/advertising/harvest/history': [['none', '?market=IT']],
  '/advertising/harvest/rules': [['none', '?market=IT']],
  '/advertising/harvest/rules/:id/history': [['none', 'r-harvest']],
  '/advertising/harvest/sources': [['none', '?market=IT']],
  '/advertising/places/picks': [['none', '']],
}
/** Reads of these files that have a test of their own (ads-money-rights-*.vitest.test.ts). */
const ELSEWHERE = /^\/advertising\/(money-pages\/(month|pools)|waste\/protected-words)(\/|$)/
/** The reads of changes, of what waits and of the saved plans, from the large route files: only these are asked here. */
const CHANGES: Record<string, Array<[Says, string]>> = {
  '/advertising/changes': [['money', ''], ['money', '?campaignId=words']],
  '/advertising/changes.csv': [['money', '']],
  '/advertising/changes/:actionLogId/undo-preview': [['none', 'log-bid']],
  '/advertising/campaigns/:id/history': [['money', 'words']],
  '/advertising/campaigns/:id/pending-writes': [['money', 'words']],
  '/advertising/bid-history': [['money', '?entityType=AD_TARGET&entityId=t-words'], ['money', '?entityIds=t-words']],
  '/advertising/action-log': [['money', '']],
  '/advertising/write-refusals': [['none', '']],
}
/** The plans of the hours and of the budgets, the rules and their questions, and page one: from the same files. */
const PLANS: Record<string, Array<[Says, string]>> = {
  // Two older pages: the board of the Control room, and the ideas of the old Suggestions page.
  '/advertising/control-room/today': [['money', '']],
  '/advertising/recommendations': [['money', '']],
  '/advertising/recommendations/brief': [['none', '']],
  '/advertising/recommendations-muted': [['none', '']],
  '/advertising/rank-schedule-groups': [['none', '']],
  '/advertising/rank-schedule-groups/:id': [['money', 'hours']],
  '/advertising/rank-schedule-groups/:id/next-24h': [['none', 'hours']],
  '/advertising/rank-schedule-groups/:id/window-fit': [['none', 'hours']],
  '/advertising/rank-schedule-groups/:id/events': [['none', 'hours']],
  '/advertising/rank-schedule-groups/:id/release-preview': [['none', 'hours']],
  '/advertising/rank-schedule-groups/coverage': [['none', '']],
  '/advertising/rank-schedule-groups/integrity': [['none', '']],
  '/advertising/automation-rules/:id': [['none', 'r-bid']],
  '/advertising/suggestions': [['money', ''], ['money', '?status=applied']],
  '/advertising/dayparting/heatmap': [['none', '']],
  '/advertising/campaigns/:id/product-dayparting': [['none', 'words']],
  '/advertising/rank-release/enabled-orphans': [['none', '']],
  '/advertising/rank-schedule-groups/write-projection': [['none', '?campaignIds=words']],
  '/advertising/portfolios/:id/coverage-set': [['money', 'PF-1']],
  '/advertising/portfolios/:id/cockpit': [['money', 'PF-1']],
  '/advertising/control-room/guardrail-grid': [['money', '']],
  '/advertising/by-product/variants': [['money', '?parentId=lamp']],
  '/advertising/budget-manager': [['none', '']],
  '/advertising/coverage-engine/log': [['none', '?days=14']],
  '/advertising/automation-rules/:id/gate-status': [['none', 'r-bid']],
  '/advertising/bid-policies': [['money', '']],
  '/advertising/autonomy/rules': [['money', '']],
  '/advertising/scope-options': [['none', '']],
  '/advertising/budget-schedules': [['none', '']],
  '/advertising/budget-schedules/:id': [['none', 'plan']],
  '/advertising/budget-schedules/hourly-performance': [['money', '']],
  '/advertising/budget-schedules/context': [['none', '']],
}
/** The reads of eBay that the lists use. */
const EBAY: Record<string, Array<[Says, string]>> = {
  '/ebay-ads/campaigns': [['money', '']],
  '/ebay-ads/campaigns/:id': [['money', 'keys']],
  '/ebay-ads/campaigns/:id/automation': [['money', 'keys']],
  '/ebay-ads/products': [['money', '?marketplace=EBAY_IT']],
  '/ebay-ads/actions': [['money', '']],
  '/ebay-ads/automation/state': [['money', '']],
  '/ebay-ads/automation/proposals': [['money', '']],
  '/ebay-ads/reconciliation': [['none', '']],
  '/ebay-ads/export.csv': [['closed', '']],
  '/ebay-ads/summary': [['money', '']],
  '/ebay-ads/trend': [['money', '']],
  '/ebay-ads/dashboard': [['money', '']],
  '/ebay-ads/products/match-candidates': [['none', '?itemId=1001&marketplace=EBAY_IT']],
  '/ebay-ads/automation/rules': [['none', '']],
  '/ebay-ads/automation/anomalies': [['none', '']],
}
/** Questions with a body: they only count. The last two write only in Nexus. */
const COUNTS: Array<[Says, string, object]> = [
  ['money', '/advertising/harvest/numbers', { items: [{ id: 'one~two', term: 'tea cup blue', adGroupIds: ['g-cups'] }] }],
  ['none', '/advertising/harvest/rules/preview', { ruleId: 'r-harvest' }],
  ['none', '/advertising/bid-rules/preview', { ruleId: 'r-bid' }],
  ['none', '/advertising/money-pages/empty-hours', { campaignIds: ['words'] }],
  ['none', '/advertising/hourly-plans/touch', { campaignIds: ['words'] }],
  ['money', '/advertising/hourly-plans/hours', { campaignIds: ['words'] }],
  ['none', '/advertising/hourly-plans/writes', { campaignIds: ['words'], windows: [{ day: 5, startHour: 8, endHour: 12, targetKey: 'x', bidPct: 50 }] }],
  ['money', '/advertising/rule-maker/try', { actions: [{ type: 'bid', windowDays: 30, campaigns: [{ id: 'words' }] }], conditions: [{ conditions: [{ metric: 'Spend', op: 'gte', value: '1' }], action: { op: 'decPct', value: '20' } }], scopeMarketplace: 'IT' }],
  ['none', '/advertising/waste/rules/preview', { ruleId: 'r-waste' }],
  ['none', '/advertising/mutations/stop', { ids: ['not-there'] }],
  ['money', '/advertising/coverage-sets/page-one/preview', {}],
  ['none', '/advertising/press', { stopWindow: 'person', requests: [{ method: 'PATCH', path: '/api/advertising/campaigns/not-there', body: { dailyBudget: 333.31 } }] }],
]
const ALLOWED: Allowed = [...PRICE,
  ['/advertising/money-pages/budgets', 'dayLimit.riseAbsCents', 'the rule of the safety gate, the same for every campaign: no budget of anybody'],
  // What a person typed into a rule is the rule: whoever may read the rules reads its limits, here in a sentence as in the rule itself.
  ...['sentence', 'words.line', 'words.blocks[].when[].value', 'words.blocks[].when[].short'].flatMap((p): Array<[string, string, string]> => ['/advertising/bid-rules', '/advertising/bid-rules/preview'].map((route) => [route, p, 'the limit in a rule'])),
  ['/advertising/budget-schedules/context', 'dayMove.riseAbsEur', 'the rule of the safety gate'],
  ['/advertising/rank-schedule-groups/:id/window-fit', 'share.spend', 'a part of the whole in percent: no amount'],
  ['/advertising/autonomy/rules', 'actions[].bidEur', 'the start bid in a rule'], ['/advertising/automation-rules/:id', 'rule.maxValueCentsEur', 'a limit that a person typed into the rule'],
  ...['/advertising/recommendations', '/advertising/recommendations-muted'].flatMap((route): Array<[string, string, string]> => [
    [route, 'counts.bid', 'how many ideas there are about bids'], [route, 'counts.budget', 'how many ideas there are about budgets'],
    [route, 'potentialMonthlyImpactCents', 'always 0 for who may not see it'], [route, 'estImpactCents', 'always 0 for who may not see it'], [route, 'defaults.minSpendCents', 'the threshold a search starts with, the same for everybody'],
  ]),
  ['/advertising/suggestions', 'families.budget', 'how many questions there are about budgets'],
  ['/advertising/top-bar', 'questions.kinds.budget', 'how many questions there are about budgets'],
]

const A = 'ads_money_rights'
let app: FastifyInstance, who = OWNER
const found: string[] = [], ask = asker(() => app, (p) => { who = p }), inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, work)
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  database = await formulaDatabase()
  // The database of a test has the time zone of the machine that made its copy, and the answers below hold its hour: here always UTC.
  await database.db.query(`SET TIME ZONE 'UTC'`)
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); vi.stubEnv('NEXUS_WASTE_FACTS_TTL_MS', '0'); vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '1')
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
  await inside(async () => {
    await fillMoneyWorld(database.client); await fillMorePages(database.client)
  })
  app = Fastify()
  app.addHook('onRoute', (r) => { if (r.method === 'GET') found.push(r.url.replace(/^\/api/, '')) })
  app.addHook('onRequest', (request, _reply, done) => { (request as any).__rbacResolved = who; (request as any).authUser = { id: 'u1', roleKeys: [], permissionsVersion: 1 }; void inside(async () => done()) })
  app.addHook('preSerialization', financialFilterHook); installAdsSavesForReader(app)
  for (const f of FILES) await app.register((await import(/* @vite-ignore */ `./advertising-${f}.routes.js`)).default, { prefix: '/api' })
  for (const f of ['advertising', 'advertising-intel', 'ebay-ads']) await app.register((await import(/* @vite-ignore */ `./${f}.routes.js`)).default, { prefix: '/api' })
  // Their reads stand in the lists of their own tests; the pages that are drawn below ask them, too.
  for (const f of ['overview', 'today', 'rank-share', 'makers', 'ai', 'bid-mode', 'brain', 'playbook', 'strategy', 'insight', 'settings', 'calendar', 'products', 'works', 'room']) await app.register((await import(/* @vite-ignore */ `./advertising-${f}.routes.js`)).default, { prefix: '/api' })
  await app.ready()
  // These two load the database late. Loaded for the first time by many reads at once, they got the real one and not the one of the test.
  await import('../services/advertising/brain/lever-state.js'); await import('../services/advertising/brain/engine-levers.js')
}, 300_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

describe('the lists of the ads', () => {
  it('every read of these files is in the list, and asks at least for the right to see ads', () => {
    const own = new Set(reads(READS).map((r) => r.route)), first = found.slice(0, found.findIndex((r) => r === '/advertising/campaigns'))
    expect([...new Set(first)].filter((r) => !ELSEWHERE.test(r)).sort()).toEqual([...own].sort())
    for (const r of reads(READS)) expect([r.route, [FEATURES.adsView, FEATURES.adsExport]]).toEqual([r.route, expect.arrayContaining([permissionForRoute('GET', `/api${r.url.split('?')[0]}`)])])
  })
  it('every key asks for one right, and only what gives another number away for the rights of both: a share of two, and what a sale leaves beside the profit', async () => {
    const { ADS_ONE_MONEY } = await import('./advertising-one.routes.js'), { RESTRICTED_FIELDS } = await import('../lib/auth/financial-fields.js')
    expect(Object.entries(ADS_ONE_MONEY).filter(([, v]) => typeof v !== 'string').map(([k]) => k).sort())
      // The ads cost of all sales; what a sale leaves, with the sales, the costs and the tax of a market that loses money: from two of them the third can be counted;
      // and over which ACoS money is lost, beside the profit and the ads cost.
      .toEqual(['costsCents', 'leavesPct', 'leavesTax', 'losesOver', 'losesOverPct', 'losesOverTax', 'previousTacos', 'profitAfterAdsTax', 'soldCents', 'tacos', 'taxCents']); expect(Object.values(RESTRICTED_FIELDS).every((v) => typeof v === 'string')).toBe(true)
  })
  it('who may see the money of the ads sees every change as it was: the same answer as the owner', async () => {
    for (const a of reads(CHANGES)) expect([a.url, (await ask(a.url, SPEND)).body]).toEqual([a.url, (await ask(a.url, OWNER)).body])
  })
  it.each([...reads(READS), ...reads(CHANGES), ...reads(PLANS), ...reads(EBAY), ...COUNTS.map(([says, route, body]): Asked => ({ says, route, url: route, body }))])('$url: $says', async (a) => expect(await moneySeen(ask, a, ALLOWED)).toEqual([]))
})

it('the ideas of Nexus carry a 0 and no yes for who may not see money; who sees ad spend gets all of it', async () => {
  interface Ideas { potentialMonthlyImpactCents: number; recommendations: Array<{ title: string; detail: string; estImpactCents: number; apply: unknown }> }
  const read = async (as: typeof OWNER) => (await ask('/advertising/recommendations', as)).json as Ideas, all = await read(OWNER), none = await read(NOBODY)
  expect(all.potentialMonthlyImpactCents).toBeGreaterThan(0); expect((await read(SPEND)).recommendations.map((r) => [r.detail, r.estImpactCents, !!r.apply])).toEqual(all.recommendations.map((r) => [r.detail, r.estImpactCents, !!r.apply]))
  expect([none.potentialMonthlyImpactCents, new Set(none.recommendations.map((r) => `${r.estImpactCents} ${r.apply} ${r.detail}`))]).toEqual([0, new Set(['0 null '])]); expect(none.recommendations.map((r) => r.title)).toEqual(all.recommendations.map((r) => r.title))
})

/**
 * The pages of the web are drawn with these answers (apps/web, noMoneyPages.vitest.test.ts): the file holds the owner's answer to each
 * question and what is different for the two others. With NEXUS_WRITE_ANSWERS=1 it is written, without it is compared.
 */
describe('the answers that the pages are drawn with', () => {
  const FILE = join(__dirname, '../../../web/src/app/marketing/ads/_shared/noMoneyAnswers.json')
  /** The ids that the database makes are others in each run. */
  const steady = (text: string, seen: Map<string, string>) => text.replace(/\bc[a-z0-9]{24}\b/g, (id) => { if (!seen.has(id)) seen.set(id, `made-${seen.size + 1}`); return seen.get(id)! })
  it('are the ones of today', async () => {
    // The parts of the Brain load each other when they are asked for the first time, several at once, and one of them can then get the true database
    // module in place of the one of this test: the first answer of the Control room said "could not be read". So they are asked once before.
    expect(await inside(async () => (await (await import('../services/advertising/brain/engine-levers.js')).brainEngineFacts()).length)).toBeGreaterThan(0)
    const kept = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, unknown>, now: Record<string, unknown> = {}
    for (const key of Object.keys(kept)) {
      const [, method, url, body] = /^(GET|POST) (\S+)(?: (.*))?$/.exec(key)!, seen = new Map<string, string>(), asked = async (as: typeof OWNER) => { const r = await ask(url!.replace(/^\/api/, ''), as, method === 'POST' ? JSON.parse(body!) as object : undefined); return { status: r.status, json: r.json == null ? null : JSON.parse(steady(JSON.stringify(r.json), seen)) as unknown } }
      const all = await asked(OWNER), n = await asked(NOBODY), s = await asked(SPEND), none = patchOf(all.json, n.json), spend = patchOf(all.json, s.json)
      const other = { ...(n.status === all.status ? {} : { none: n.status }), ...(s.status === all.status ? {} : { spend: s.status }) }
      now[key] = { status: all.status, all: all.json, ...(none ? { none } : {}), ...(spend ? { spend } : {}), ...(Object.keys(other).length ? { other } : {}) }
    }
    if (process.env.NEXUS_WRITE_ANSWERS === '1') writeFileSync(FILE, `{\n${Object.entries(now).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`)
    else for (const k of Object.keys(kept)) expect([k, now[k]]).toEqual([k, kept[k]])
  }, 300_000)
  it('an Operations manager gets what a person gets who sees ad spend alone: the role has no other right to money', () => {
    expect(SYSTEM_ROLES.OPS_MANAGER.permissions.filter((p) => p.startsWith('financials.'))).toEqual([FIELDS.financialsAdspendView])
  })
})
