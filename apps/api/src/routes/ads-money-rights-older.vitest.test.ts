/**
 * What a person without the right to see money gets from the OLDER reads of the ads: the large route files, eBay, the settings of the
 * strategy and of the playbook. Real requests on PostgreSQL (PGlite, production schema), business profiles ON, with the hooks of the
 * server. How an answer is looked at: ../test-support/ads-money-rights.ts. Which address is closed, and which names are money there:
 * ../services/advertising/older-money.ts.
 *
 * Every GET of EVERY route file of the ads stands in a list of an ads-money-rights test: a new one fails here until it does. Values are
 * made up.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { financialFilterHook } from '../lib/auth/field-filter.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { installAdsSavesForReader } from '../services/advertising/saves-for-reader.js'
import { adMoneySeen, ago, asker, fillMoneyWorld, MARGINS, moneySeen, NOBODY, NOW, OWNER, PRICE, reads, SPEND, type Allowed, type Says } from '../test-support/ads-money-rights.js'
import { NEEDS_MONEY, OLDER_CLOSED, OLDER_HIDDEN } from '../services/advertising/older-money.js'
import { fillMorePages } from '../test-support/ads-money-rights-more.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
// One service takes the client from the package itself.
vi.mock('@nexus/database', async (real) => ({ ...await real<object>(), prisma: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return { addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, readinessQueue: queue, agentPlanQueue: null, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, getQueueStats: vi.fn(async () => ({})), getRedisRuntimeStatus: () => ({ configured: false }), redis: { connection: {} } }
})
// Every request reads by itself: an answer that was kept for the owner is no proof for anybody else.
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
vi.mock('../services/advertising/today/shared-read.js', () => ({ sharedRead: async (_k: string, _s: number, work: () => Promise<unknown>) => work() }))

const READS: Record<string, Array<[Says, string]>> = {
  '/advertising/actions/:executionId/log': [['none', 'nothing']],
  '/advertising/actors': [['none', '']],
  '/advertising/ad-groups': [['none', '?campaignId=words'], ['none', '']],
  '/advertising/ad-groups/:id': [['money', 'g-words']],
  '/advertising/ads-mode': [['none', '']],
  '/advertising/ai-goals': [['money', '']],
  '/advertising/alerts': [['closed', '']],
  '/advertising/ams/status': [['none', '']],
  '/advertising/apply-rules/cursor': [['closed', '']],
  '/advertising/audience-templates': [['none', '']],
  '/advertising/audiences': [['none', '']],
  '/advertising/automation-analytics': [['none', '']],
  '/advertising/automation-feed': [['none', '']],
  '/advertising/automation-health': [['none', '']],
  '/advertising/automation-impact': [['none', '']],
  '/advertising/automation-rule-executions': [['none', '']],
  '/advertising/automation-rules': [['money', '']],
  '/advertising/automation-rules/activity': [['none', '']],
  '/advertising/automation/playbook': [['none', '']],
  '/advertising/automation/playbook/capture': [['none', '?market=IT&productToken=Words&campaignIds=words']],
  '/advertising/automation/playbook/compile': [['none', '?market=IT&productId=lamp-s']],
  '/advertising/automation/playbook/effective': [['money', '?market=IT&productId=lamp']],
  '/advertising/automation/playbook/history': [['none', '']],
  '/advertising/automation/playbook/templates': [['none', '']],
  '/advertising/automation/state': [['none', '']],
  '/advertising/automation/strategy': [['money', '']],
  '/advertising/automation/strategy/effective': [['money', '?market=IT']],
  '/advertising/automation/strategy/history': [['none', '?market=IT'], ['none', '']],
  '/advertising/automations/cursor': [['none', '']],
  '/advertising/autonomy/conflicts': [['none', '']],
  '/advertising/autonomy/graduation': [['none', '']],
  '/advertising/autopilot-plans': [['closed', '']],
  '/advertising/autopilot-plans/:id': [['closed', 'goal']],
  '/advertising/autopilot-plans/:id/backtest': [['closed', 'goal']],
  '/advertising/autopilot-plans/:id/decisions': [['closed', 'goal']],
  '/advertising/autopilot/simulate': [['none', '?planId=goal']],
  '/advertising/bid-policies': [['money', '']],
  '/advertising/bid-grid': [['closed', '?market=IT']],
  '/advertising/bid-optimizer/preview': [['none', '']],
  '/advertising/blueprint-applications': [['none', '']],
  '/advertising/blueprint-applications/:id': [['none', 'start']],
  '/advertising/blueprints': [['none', '']],
  '/advertising/blueprints/:id': [['none', 'nothing']],
  '/advertising/blueprints/sources': [['money', '']],
  '/advertising/brand-metrics': [['none', '']],
  '/advertising/brand-metrics/debug': [['closed', '']],
  '/advertising/budget-binding': [['closed', '']],
  '/advertising/budget-grid': [['closed', '?market=IT']],
  '/advertising/budget-grid/cursor': [['money', '?market=IT']],
  '/advertising/budget-schedules/:id': [['money', 'plan']],
  '/advertising/suggestions': [['money', ''], ['money', '?status=applied']],
  '/advertising/rank-release/enabled-orphans': [['money', '']],
  '/advertising/budget-manager': [['money', '']],
  '/advertising/budget-manager/campaigns': [['money', '?marketplace=IT']],
  '/advertising/budget-manager/enforcement': [['closed', '']],
  '/advertising/budget-pools': [['money', '']],
  '/advertising/budget-pools/:id': [['money', 'pool']],
  '/advertising/budget-pools/:id/history': [['none', 'pool']],
  '/advertising/budget-rules/strip': [['none', '']],
  '/advertising/bulk/export': [['closed', '']],
  '/advertising/bulk/export/estimate': [['none', '']],
  '/advertising/bulk/export/scope-options': [['none', '']],
  '/advertising/bulk/import/:id': [['closed', 'sheet']],
  '/advertising/bulk/import/:id/annotated': [['closed', 'sheet']],
  '/advertising/bulk/imports': [['none', '']],
  '/advertising/campaign-builder/auto-bid-suggestions': [['none', '?market=IT']],
  '/advertising/campaign-rule-assignments': [['none', '']],
  '/advertising/campaigns': [['money', ''], ['money', '?limit=500']],
  '/advertising/campaigns/:id': [['closed', 'words']],
  '/advertising/campaigns/:id/dayparting': [['money', 'words']],
  '/advertising/campaigns/:id/placements': [['money', 'words']],
  '/advertising/campaigns/:id/self-competition': [['none', 'words']],
  '/advertising/campaigns/:id/settings': [['none', 'words']],
  '/advertising/connections': [['none', '']],
  '/advertising/control-room/control-changes': [['none', '']],
  '/advertising/control-room/engine/:key': [['none', 'budget-manager'], ['none', 'ads-bid-optimizer']],
  '/advertising/control-room/foresight': [['none', '']],
  '/advertising/control-room/guardrails': [['money', '']],
  '/advertising/control-room/levers': [['none', '']],
  '/advertising/coverage/contests': [['closed', '?market=IT']],
  '/advertising/coverage/scoreboard': [['closed', '?market=IT']],
  '/advertising/cron-status': [['none', '']],
  '/advertising/cron/advertising-rule-evaluator/status': [['none', '']],
  '/advertising/data-vintage': [['none', '']],
  '/advertising/dayparting-intel': [['money', '']],
  '/advertising/dayparting/cursor': [['none', '']],
  '/advertising/debug/advertised-product-report': [['closed', '']],
  '/advertising/debug/product-ad-reconcile': [['closed', '']],
  '/advertising/debug/target-breakdown': [['closed', '?campaignId=words']],
  '/advertising/delivery-state': [['none', '']],
  '/advertising/digest/weekly': [['money', '']],
  '/advertising/digest/weekly/preview': [['closed', '']],
  '/advertising/drift': [['closed', '']],
  '/advertising/dsp': [['none', '']],
  '/advertising/dsp/meta': [['none', '']],
  '/advertising/economics': [['closed', '']],
  '/advertising/economics/jobs': [['none', '']],
  '/advertising/eligibility': [['none', '?marketplace=IT']],
  '/advertising/events': [['closed', '']],
  '/advertising/fba-storage-age': [['none', '']],
  '/advertising/fba-storage-age/:productId': [['none', 'lamp-s']],
  '/advertising/funnel/state': [['none', '?productId=lamp-s']],
  '/advertising/harvest/preview': [['money', '?marketplace=IT']],
  '/advertising/incrementality': [['closed', '']],
  '/advertising/insights': [['closed', '']],
  '/advertising/keyword-actions/ceilings': [['closed', '']],
  '/advertising/keyword-actions/changes': [['money', '?market=IT&term=warm%20lamp']],
  '/advertising/keyword-actions/preview': [['money', '?market=IT&term=warm%20lamp&action=bid&bidCents=3000']],
  '/advertising/keyword-actions/proposals': [['closed', '?market=IT&term=warm%20lamp']],
  '/advertising/keyword-protections': [['none', '']],
  '/advertising/keyword-ranks': [['none', '?marketplace=IT']],
  '/advertising/keyword-tracker': [['none', '?market=IT']],
  '/advertising/keyword-tracker/feed-health': [['none', '']],
  '/advertising/keyword-tracker/term': [['closed', '?market=IT&kw=warm%20lamp']],
  '/advertising/keyword-watchlists': [['none', '']],
  '/advertising/keyword-watchlists/:id/terms': [['none', 'nothing']],
  '/advertising/marketing-stream/debug-sample': [['closed', '']],
  '/advertising/marketing-stream/status': [['none', '']],
  '/advertising/momentum': [['money', '']],
  '/advertising/ontology/children': [['money', '?parentType=campaign&parentId=words'], ['money', '?parentType=adgroup&parentId=g-words']],
  '/advertising/overview/v1': [['money', '']],
  '/advertising/pacing/preview': [['none', '']],
  '/advertising/placement-rules/strip': [['none', '']],
  '/advertising/placements': [['closed', '?market=IT']],
  '/advertising/placements/cursor': [['none', '?market=IT']],
  '/advertising/placements/preview': [['closed', '?market=IT&lane=top&pct=20&campaignIds=words']],
  '/advertising/portfolios': [['none', '']],
  '/advertising/portfolios/overview': [['money', '']],
  '/advertising/product-ads': [['closed', '?productId=lamp-s']],
  '/advertising/product-sets': [['none', '']],
  '/advertising/product-sets/:id': [['none', 'nothing']],
  '/advertising/profit/by-campaign': [['closed', '']],
  '/advertising/profit/daily': [['closed', '']],
  '/advertising/rank-plans': [['none', '']],
  '/advertising/rank-runtime': [['none', '']],
  '/advertising/rank-schedule-groups/:id/events/:eventId/arm-preview': [['none', 'hours~nothing']],
  '/advertising/rank-schedule-groups/blast-radius': [['none', '?campaignIds=words']],
  '/advertising/rank-schedule-groups/memberships': [['none', '']],
  '/advertising/rank-targets': [['none', '']],
  '/advertising/rank-templates': [['none', '']],
  '/advertising/reconcile': [['closed', '']],
  '/advertising/reconcile/targets': [['none', '']],
  '/advertising/reporting/brand': [['none', '']],
  '/advertising/reporting/business-context': [['closed', '?from=2026-02-20&to=2026-03-19']],
  '/advertising/reporting/coverage': [['none', '']],
  '/advertising/reporting/custom-metrics': [['none', '']],
  '/advertising/reporting/custom-metrics/preview': [['none', '?reportId=campaign&formula=spend/clicks']],
  '/advertising/reporting/export': [['money', '?reportId=campaign&window=last30&format=csv']],
  '/advertising/reporting/hierarchy': [['money', '']],
  '/advertising/reporting/hourly': [['closed', '?from=2026-02-20&to=2026-03-19']],
  '/advertising/reporting/imports': [['none', '']],
  '/advertising/reporting/imports/:id/errors': [['none', 'file']],
  '/advertising/reporting/market-share': [['none', '?market=IT']],
  '/advertising/reporting/pipeline': [['none', '']],
  '/advertising/reporting/public/share/:token': [['none', 'nothing']],
  '/advertising/reporting/run': [['none', '?reportId=campaign&window=last30']],
  '/advertising/reporting/saved': [['none', '']],
  '/advertising/reporting/saved/:id': [['none', 'nothing']],
  '/advertising/reporting/saved/:id/versions': [['none', 'nothing']],
  '/advertising/reporting/schedules': [['none', '']],
  '/advertising/reporting/schedules/:id/deliveries': [['none', 'nothing']],
  '/advertising/reporting/shares': [['none', '']],
  '/advertising/reporting/summary': [['money', '?reportId=campaign&window=last30']],
  '/advertising/reporting/views': [['none', '']],
  '/advertising/reports': [['none', '']],
  '/advertising/reports/:id': [['none', 'nothing']],
  '/advertising/reports/negative-keyword-candidates': [['closed', '?marketplace=IT']],
  '/advertising/reports/search-terms': [['closed', ''], ['closed', '?marketplace=IT']],
  '/advertising/retail-readiness': [['none', '?marketplace=IT']],
  '/advertising/retention/preview': [['none', '']],
  '/advertising/rule-templates': [['none', '']],
  '/advertising/sb-template': [['none', '?marketplace=IT']],
  '/advertising/schedules': [['closed', '']],
  '/advertising/search-query-performance': [['none', '?marketplace=IT']],
  '/advertising/share-of-voice': [['closed', '?market=IT']],
  '/advertising/share-of-voice-page': [['money', '?market=IT']],
  '/advertising/share-of-voice-page/row': [['money', '?market=IT&query=warm%20lamp']],
  '/advertising/sov/strip': [['none', '?market=IT']],
  '/advertising/spend-ceilings': [['money', '']],
  '/advertising/sqp/debug': [['none', '']],
  '/advertising/suggestions/count': [['none', '']],
  '/advertising/suggestions/cursor': [['none', '']],
  '/advertising/suggestions/pricing': [['closed', '']],
  '/advertising/summary': [['closed', '']],
  '/advertising/target-acos': [['closed', '?marketplace=IT&productId=lamp-s']],
  '/advertising/target-acos/fleet': [['closed', '']],
  '/advertising/targets': [['money', '?campaignId=words'], ['money', '?adGroupId=g-words']],
  '/advertising/trends': [['closed', '?marketplace=IT']],
  '/advertising/trends/sparklines': [['none', '?campaignId=words']],
  '/advertising/trust': [['none', '']],
  '/advertising/v1/exports': [['none', '']],
  '/advertising/write-refusals': [['money', '']],
  '/ebay-ads/ad-groups/:id': [['none', 'nothing']],
  '/ebay-ads/automation/executions': [['none', '']],
  '/ebay-ads/automation/proposals/:id/rollback': [['money', 'over']],
  '/ebay-ads/automation/rules/:id': [['none', 'nothing']],
  '/ebay-ads/automation/rules/:id/versions': [['none', 'nothing']],
  '/ebay-ads/automation/rules/templates': [['none', '']],
  '/ebay-ads/builder/choices': [['none', '?marketplace=EBAY_IT']],
  '/ebay-ads/builder/templates': [['none', '']],
  '/ebay-ads/campaigns/:id': [['money', 'keys']],
  '/ebay-ads/campaigns/:id/search-terms': [['none', 'keys']],
  '/ebay-ads/dashboard': [['money', '']],
  '/ebay-ads/digest/latest': [['none', '']],
  '/ebay-ads/digests': [['none', '']],
  '/ebay-ads/digests/:id': [['none', 'nothing']],
  '/ebay-ads/status': [['none', '']],
  '/ebay-ads/write-mode': [['none', '']],
}
/** Closed, and only Amazon could answer them, or they are a stream without an end: here only the persons without the right ask. */
const FROM_AMAZON: Array<[string, string]> = [['/advertising/autopilot-plans/:id/decisions/stream', 'goal'], ['/advertising/debug/report-download/:jobId', 'job'], ['/advertising/debug/report-status/:jobId', 'job'], ['/advertising/debug/export-status', '?profileId=P-IT&exportId=e']]
const NOT_ASKED: Readonly<Record<string, string>> = {
  '/advertising/execution-events': 'a stream without an end: which rule ran, for which campaign, and how it ended',
  '/advertising/reporting/public/share/:token': 'for whoever has the link: what stands in it is decided when it is made',
  '/advertising/ams/subscriptions': 'asks Amazon: the ids of the streams', '/advertising/marketing-stream/subscriptions': 'asks Amazon: the ids of the streams', '/advertising/debug/probe-endpoints/profiles': 'asks Amazon: the ids of the profiles',
  '/ebay-ads/account-health': 'asks eBay: whether the account may advertise', '/internal/bidding/contexts': 'for the bidding service, with its own key',
}
const ALLOWED: Allowed = [...PRICE,
  ['/advertising/automation-rules', 'maxValueCentsEur', 'a limit that a person typed into the rule'], ['/advertising/automation-rules', 'actions[].bidEur', 'the start bid in a rule'],
  ['/advertising/suggestions', 'families.budget', 'how many questions there are about budgets'], ['/advertising/suggestions/count', 'families.budget', 'how many questions there are about budgets'], ['/advertising/harvest/preview', 'criteria.defaults.minSpendCents', 'the threshold a search starts with, the same for everybody'],
  ['/advertising/automation/playbook/capture', 'claude.budget', 'may Claude change it by itself: "ask"'],
  // Fixed words of Nexus, the same for every business: the lowest bid that Amazon takes, and what applies when nothing is set.
  ...['capture', 'compile'].map((k): [string, string, string] => [`/advertising/automation/playbook/${k}`, 'note', 'fixed words']), ['/advertising/automation/strategy/effective', 'markets[].fields[].readBy[]', 'fixed words'],
  ...['', '/effective', '/history'].map((k): [string, string, string] => [`/advertising/automation/strategy${k}`, 'readByNote', 'fixed words']),
  ...['bid', 'budget'].map((k): [string, string, string] => ['/advertising/autonomy/conflicts', `actors[].fields.${k}[]`, 'which way a rule may move it']),
]

/** What only these reads have: a row of Amazon's economics, a write that was refused, a budget that differs, a campaign of eBay with limits. */
async function fillOlder(c: any): Promise<void> {
  const day = new Date(`${ago(3).toISOString().slice(0, 10)}T00:00:00Z`)
  await c.amazonEconomicsDaily.create({ data: { marketplaceId: 'made-up', marketplace: 'IT', date: day, parentAsin: 'B0LAMP0000', childAsin: 'B0LAMP0001', msku: 'LAMP-S', currencyCode: 'EUR', unitsOrdered: 2, netProductSales: '1019.17', netProceedsTotal: '246.54', feesTotal: '152.89', adsTotal: '213.47', costOfGoodsSold: '406.27', raw: {}, reportedAt: ago(1) } })
  await c.adWriteRefusal.create({ data: { deniedAt: 'value-cap', reason: 'a budget of €713.17 is over the limit', marketplace: 'IT', campaignId: 'words', entityType: 'CAMPAIGN', entityId: 'words', payloadValueCents: 71_317, createdAt: ago(1) } })
  // A campaign with limits of its own: a read that hands on the whole campaign shows itself.
  await c.campaign.update({ where: { id: 'words' }, data: { minBidCents: 1_013, maxBidCents: 6_737 } })
  // A goal of its own, and a schedule that has set a budget already.
  await c.campaign.update({ where: { id: 'words' }, data: { dynamicBidding: { targetAcos: 0.317 } } })
  await c.budgetSchedule.update({ where: { id: 'plan' }, data: { lastApplied: { words: { at: ago(1).toISOString(), state: 'applied', budget: 713.17, ownCents: 71_317, baseCents: 42_731 } } } })
  // Bids that an old hourly plan left low; and what an engine wrote down after a yes: each kind of action has names of its own.
  await c.campaign.update({ where: { id: 'cups' }, data: { bidsSuppressedAt: ago(9), bidsSuppressedBy: 'automation:rank-defend-old', bidsSuppressedFloorCents: 211 } })
  await c.adTarget.update({ where: { id: 't-cups' }, data: { suppressedFromBidCents: 4_127, bidCents: 211 } })
  await c.adsRuleSuggestion.update({ where: { id: 's2' }, data: { appliedResult: { ok: true, by: 'u1', output: { campaignId: 'words', newDailyBudget: 23.45, was: '713.17', wouldChange: '71→57 cents', outboundQueueId: 'q-1' }, override: { value: 427.31 }, error: 'payload value 71317 exceeds cap 60037', at: '2026-03-19T10:00:00.000Z' } } })
  // As the write gate says it: in cents, and with bare numbers.
  for (const reason of ['bid 7129¢ is below the 7151¢ floor (Italy)', 'payload value 71317 exceeds cap 60037']) await c.adWriteRefusal.create({ data: { deniedAt: 'value-cap', reason, marketplace: 'IT', campaignId: 'words', entityType: 'AD_TARGET', entityId: 't-words', payloadValueCents: 7_129, createdAt: ago(1) } })
  await c.adDrift.create({ data: { entityType: 'CAMPAIGN', entityId: 'words', marketplace: 'IT', entityName: 'Words', field: 'dailyBudget', ourValue: '713.17', amazonValue: '427.31', classification: 'EXTERNAL_CHANGE', firstDetectedAt: ago(2), lastDetectedAt: ago(1) } })
  // Rows that came with a report of Amazon: a sum of a month leaves out the ones without.
  await c.amazonAdsDailyPerformance.updateMany({ data: { reportRunId: 'run' } })
  await c.importJob.create({ data: { id: 'sheet', jobName: 'Test sheet', filename: 'sheet.xlsx', fileKind: 'xlsx', targetEntity: 'adsBulksheet', status: 'PENDING_PREVIEW', totalRows: 0 } })
  await c.adsConsoleImport.create({ data: { id: 'file', fileName: 'report.csv', fileSize: 10, status: 'COMMITTED', costCents: 71_317n, salesCents: 42_731n, errors: [{ line: 3, field: 'Total cost', value: '€713.17x', message: 'Not a number' }] } })
  // A yes that took a rate down; "Take back" would put it over what a sale leaves now.
  await c.ebayAdsProposal.create({ data: { id: 'over', kind: 'adjust_ad_rate', proposedKey: 'adjust_ad_rate:1001', status: 'APPLIED', decidedAt: ago(1), entityRef: { campaignId: 'rates', listingId: '1001', marketplace: 'EBAY_IT' }, proposedAction: { from: '12.7%', to: '8%', inverse: { type: 'set_rate', ratePct: 12.7 } }, reasoning: {}, appliedResult: { ok: true, did: { rates: { 1001: { was: 12.7, set: 8 } } } } } })
  await c.ebayCampaignAutomationPolicy.create({ data: { campaignId: 'keys', rateCapPct: '12.70', rateFloorPct: '2.10', bidCapCents: 5_009 } })
}
const A = 'ads_money_rights_older', FILES = ['advertising', 'advertising-intel', 'keyword-actions', 'ebay-ads', 'advertising-strategy', 'advertising-playbook'] as const
let app: FastifyInstance, who = OWNER
const found: string[] = [], ask = asker(() => app, (p) => { who = p }), inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, work)
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  database = await formulaDatabase()
  await database.db.query(`SET TIME ZONE 'UTC'`)
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); vi.stubEnv('NEXUS_WASTE_FACTS_TTL_MS', '0'); vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '1')
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
  await inside(async () => { await fillMoneyWorld(database.client); await fillMorePages(database.client); await fillOlder(database.client) })
  app = Fastify()
  app.addHook('onRoute', (r) => { if (r.method === 'GET') found.push(r.url.replace(/^\/api/, '')) })
  app.addHook('onRequest', (request, _reply, done) => { (request as any).__rbacResolved = who; (request as any).authUser = { id: 'u1', roleKeys: [], permissionsVersion: 1 }; void inside(async () => done()) })
  app.addHook('preSerialization', financialFilterHook); installAdsSavesForReader(app)
  for (const f of FILES) await app.register((await import(/* @vite-ignore */ `./${f}.routes.js`)).default, { prefix: '/api' })
  await app.ready()
}, 300_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

describe('the older reads of the ads', () => {
  it('🔴 a new read of the ads stands in a list, or here with the reason why it is not asked', () => {
    const lists = readdirSync(__dirname).filter((f) => /^ads-money-rights.*\.vitest\.test\.ts$/.test(f)).map((f) => readFileSync(join(__dirname, f), 'utf8')).join('\n')
    const mine = new Set(FILES.map((f) => `${f}.routes.ts`)), GET = /\b(?:app|fastify)\.get(?:<[^(]*>)?\(\s*['"`]([^'"`]+)['"`]/g
    // The files that this test does not load are read as text. An address put together from parts stands in the list of its own test, which loads it.
    const others = readdirSync(__dirname).filter((f) => /^(advertising.*|ebay-ads.*|keyword-actions.*)\.routes\.ts$/.test(f) && !mine.has(f)).flatMap((f) => [...readFileSync(join(__dirname, f), 'utf8').matchAll(GET)].map((m) => m[1]!)).filter((r) => !r.includes('${'))
    expect(others.length).toBeGreaterThan(100); expect(found.length).toBeGreaterThan(200)
    expect([...new Set([...found, ...others])].filter((r) => !lists.includes(`'${r}'`)).sort()).toEqual([])
    expect(Object.keys(NOT_ASKED).filter((r) => !found.includes(r))).toEqual([])
  })
  it('every address of the two lists is there, and is asked below as what it is', () => {
    const closed = Object.keys(OLDER_CLOSED), hidden = Object.keys(OLDER_HIDDEN)
    expect([...closed, ...hidden].filter((r) => !found.includes(r))).toEqual([]); expect(closed.filter((r) => hidden.includes(r))).toEqual([])
    expect(closed.filter((r) => !FROM_AMAZON.some(([x]) => x === r) && !READS[r]?.every(([says]) => says === 'closed'))).toEqual([]); expect(hidden.filter((r) => !READS[r])).toEqual([])
  })
  it.each(reads(READS))('$url: $says', async (a) => expect([...await moneySeen(ask, a, ALLOWED), ...await adMoneySeen(ask, a, ALLOWED)]).toEqual([]), 60_000)
  it.each(FROM_AMAZON)('%s: closed before Amazon is asked, and before a stream begins', async (route, parts) => {
    const [a] = reads({ [route]: [['closed', parts]] }); for (const p of [NOBODY, MARGINS]) expect((await ask(a!.url, p)).status).toBe(403)
  })
  it('🔴 what is closed opens with the rights it names, all of them, and with no other', async () => {
    for (const a of reads(READS).filter((r) => OLDER_CLOSED[r.route])) {
      const rights = OLDER_CLOSED[a.route]!, as = (...x: string[]) => ({ ...NOBODY, permissions: new Set([...NOBODY.permissions, ...x]) })
      expect([a.url, (await ask(a.url, as(...rights))).status]).toEqual([a.url, 200])
      for (const one of rights) expect([a.url, one, (await ask(a.url, as(...rights.filter((r) => r !== one)))).status]).toEqual([a.url, one, 403])
    }
  }, 120_000)
  it('it says why, in a sentence that a page can show', async () => expect((await ask('/advertising/incrementality?windowDays=28', NOBODY)).json).toEqual({ error: NEEDS_MONEY, code: 'forbidden' }))
})

describe('a limit that a person cannot see', () => {
  const put = async (path: string, as: typeof OWNER, body: object) => { who = as; const r = await app.inject({ method: 'PUT', url: `/api/advertising/${path}`, payload: body }); expect(r.statusCode, r.body).toBe(200); return r.json() as Record<string, Record<string, unknown>> }
  it('🔴 stays when they switch it off, and its amount does not come back in the answer', async () => {
    const at = { grain: 'MARKET', scopeId: 'IT', label: 'Italy' }, kept = () => inside(() => database.client.adSpendCeiling.findFirst({ where: { scopeId: 'IT' } }))
    await put('spend-ceilings', OWNER, { ...at, dailyCapCents: 71_317 })
    // The page has no amount to send: nothing, or an empty one.
    for (const cap of [{}, { dailyCapCents: null }]) for (const enabled of [false, true]) {
      const said = await put('spend-ceilings', NOBODY, { ...at, ...cap, enabled })
      expect(said.ceiling).not.toHaveProperty('dailyCapCents'); expect(await kept()).toMatchObject({ dailyCapCents: 71_317, enabled })
    }
    await put('spend-ceilings', NOBODY, { ...at, dailyCapCents: 5_009 }); expect(await kept()).toMatchObject({ dailyCapCents: 5_009 })
    expect((await put('spend-ceilings', OWNER, { ...at, dailyCapCents: null })).ceiling).toMatchObject({ dailyCapCents: null }); expect(await kept()).toMatchObject({ dailyCapCents: null })
  })
  it('🔴 the same for the lowest and the highest bid of a market', async () => {
    const at = { grain: 'MARKET', scopeId: 'IT', label: 'Italy' }, kept = () => inside(() => database.client.adBidPolicy.findFirst({ where: { scopeId: 'IT' } }))
    await put('bid-policies', OWNER, { ...at, minBidCents: 12, maxBidCents: 5_009 })
    const said = await put('bid-policies', NOBODY, { ...at, minBidCents: null, maxBidCents: null, enabled: false })
    expect(said.policy).not.toHaveProperty('minBidCents'); expect(said.policy).not.toHaveProperty('maxBidCents'); expect(await kept()).toMatchObject({ minBidCents: 12, maxBidCents: 5_009, enabled: false })
    // Below the hidden lowest one: no, and the answer does not tell how low that is.
    who = NOBODY; const no = await app.inject({ method: 'PUT', url: '/api/advertising/bid-policies', payload: { ...at, maxBidCents: 7 } }); expect(no.statusCode).toBe(400); expect(no.body).not.toMatch(/12/)
    await put('bid-policies', OWNER, { ...at, minBidCents: null, maxBidCents: 5_009 }); expect(await kept()).toMatchObject({ minBidCents: null, maxBidCents: 5_009 })
  })
})

it('the changes of a search word: who and when, without the bid', async () => {
  const items = async (as: typeof OWNER) => ((await ask('/advertising/keyword-actions/changes?market=IT&term=warm%20lamp', as)).json as { items: Array<Record<string, unknown>> }).items, all = await items(OWNER), none = await items(NOBODY)
  expect(all.map((i) => [i.oldValue, i.newValue])).toContainEqual(['3719', '2903']); expect(none.map((i) => [i.id, i.at, i.field])).toEqual(all.map((i) => [i.id, i.at, i.field]))
  expect(new Set(none.map((i) => `${i.oldValue} ${i.newValue} ${i.reason}`))).toEqual(new Set(['null null null'])); expect(await items(SPEND)).toEqual(all)
})

it('eBay: a rate beside what the sale leaves for it asks for the right to both', async () => {
  const says = async (...rights: string[]) => /12\.7% vs BE 8\.1%/.test((await ask('/ebay-ads/dashboard', { ...NOBODY, permissions: new Set([...NOBODY.permissions, ...rights]) })).body), spend = FIELDS.financialsAdspendView, left = FIELDS.financialsMarginsView
  expect([await says(), await says(spend), await says(left), await says(spend, left)]).toEqual([false, false, false, true])
})

it('what was refused: that, when and why, without the bid and the limit in the sentence; the owner reads it whole', async () => {
  const why = async (as: typeof OWNER) => ((await ask('/advertising/write-refusals', as)).json as { recent: Array<{ reason: string }> }).recent.map((r) => r.reason).sort()
  expect(await why(OWNER)).toEqual(['a budget of €713.17 is over the limit', 'bid 7129¢ exceeds the 7121¢ ceiling (Campaign.maxBidCents on words)', 'bid 7129¢ is below the 7151¢ floor (Italy)', 'payload value 71317 exceeds cap 60037'])
  expect(await why(NOBODY)).toEqual(['a budget of … is over the limit', 'bid … exceeds the … ceiling (Campaign.maxBidCents on words)', 'bid … is below the … floor (Italy)', 'payload value … exceeds cap …']); expect(await why(SPEND)).toEqual(await why(OWNER))
})

it('a campaign of the list with days, and its settings: no amount under a name of its own', async () => {
  const LIST = '/advertising/campaigns?startDate=2026-03-01&endDate=2026-03-19', OWN = ['spend', 'sales', 'sameSkuSales', 'otherSales', 'asp', 'ntbSales', 'kindleRoyalties', 'curBudgetUtilBudget', 'minBidCents', 'maxBidCents', 'minBudgetCents', 'maxBudgetCents', 'targetAcos']
  const line = async (as: typeof OWNER) => ((await ask(LIST, as)).json as { items: Array<Record<string, unknown>> }).items.find((i) => i.id === 'words')!, all = await line(OWNER), none = await line(NOBODY)
  // The owner's line has each of these names: one that is called otherwise tomorrow is missed here.
  expect(OWN.filter((k) => !(k in all))).toEqual([]); expect(OWN.filter((k) => k in none)).toEqual([]); expect([none.name, none.clicks]).toEqual([all.name, all.clicks]); expect(await line(SPEND)).toMatchObject({ spend: all.spend, targetAcos: 0.317 })
  const goal = async (as: typeof OWNER) => (await ask('/advertising/campaigns/words/settings', as)).json as Record<string, unknown>
  expect((await goal(OWNER)).targetAcos).toBe(0.317); expect(await goal(NOBODY)).not.toHaveProperty('targetAcos')
})

it('🔴 what an engine wrote down after a yes: that it is done, by whom and when, and no number of it under any name', async () => {
  const done = async (as: typeof OWNER) => ((await ask('/advertising/suggestions?status=applied', as)).json as { items: Array<{ id: string; appliedResult: object }> }).items.find((i) => i.id === 's2')!.appliedResult
  expect(await done(OWNER)).toMatchObject({ output: { newDailyBudget: 23.45, was: '713.17', wouldChange: '71→57 cents' }, override: { value: 427.31 } }); expect(await done(SPEND)).toEqual(await done(OWNER))
  expect(await done(NOBODY)).toEqual({ ok: true, by: 'u1', output: { campaignId: 'words', newDailyBudget: null, was: null, wouldChange: '…→…', outboundQueueId: 'q-1' }, override: { value: null }, error: 'payload value … exceeds cap …', at: '2026-03-19T10:00:00.000Z' })
})
it('🔴 bids that an old plan left low: which ones, and no bid', async () => {
  const low = async (as: typeof OWNER) => ((await ask('/advertising/rank-release/enabled-orphans', as)).json as { items: Array<{ campaignId: string; floor: object; bids: Array<Record<string, unknown>> }> }).items, all = await low(OWNER), none = await low(NOBODY)
  expect(all.find((i) => i.campaignId === 'cups')?.bids).toContainEqual(expect.objectContaining({ id: 't-cups', currentCents: 211, backCents: 4_127 }))
  expect(none.map((i) => i.bids.map((b) => [b.id, 'currentCents' in b, 'backCents' in b]))).toEqual(all.map((i) => i.bids.map((b) => [b.id, false, false]))); expect(none.some((i) => 'floorCents' in i.floor)).toBe(false)
})
