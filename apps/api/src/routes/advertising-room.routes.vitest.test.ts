/**
 * The Control room's reads through the real routes on PGlite (production schema): every helper of both shops in one list, the step a
 * person set beside what the shop's switch lets it do, what it did in 7 days, what is wrong with it, and one window. Every name is
 * made up; nothing is sent anywhere.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { nowOf, type AdsRoom, type AdsRoomHelper } from '@nexus/shared/ads-room'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { formulaDatabase } from '../test-support/formula-database.js'
import { withoutTimes } from '../test-support/without-times.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => { const queue = { add: vi.fn(), addBulk: vi.fn(), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }; return { addJobSafely: vi.fn(), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, readinessQueue: queue, agentPlanQueue: queue, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(), closeQueue: vi.fn(), getRedisRuntimeStatus: () => ({ configured: false, status: 'not-initialized' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: null } })
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))

const businesses = { own: LEGACY_WORKSPACE_ID, other: 'ws-room-other' }, OWNER: ResolvedPermissions = { isOwner: true, permissions: new Set() }, NO_MONEY: ResolvedPermissions = { isOwner: false, permissions: new Set<string>([FEATURES.adsView]) }
let here: keyof typeof businesses = 'own', who = OWNER, app: FastifyInstance
const context = () => ({ workspaceId: businesses[here], actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }), inside = <T>(work: () => Promise<T>) => withWorkspace(context(), work), db = () => database.client as any // eslint-disable-line @typescript-eslint/no-explicit-any
const get = async (url: string) => { const r = await app.inject({ method: 'GET', url: `/api/advertising/room/${url}` }); return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null } }
const room = async (): Promise<AdsRoom> => (await get('helpers')).body, one = (r: AdsRoom, id: string): AdsRoomHelper => r.helpers.find((h) => h.id === id)!
const DAY = 86_400_000, ago = (d: number) => new Date(Date.now() - d * DAY)
const dials = (amazon: object, ebay: object = {}) => inside(async () => { await db().adsAutomationState.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...amazon }, update: amazon }); if (Object.keys(ebay).length) await db().marketingAutomationState.updateMany({ where: { channel: 'EBAY' }, data: ebay }) })

beforeAll(async () => {
  database = await formulaDatabase()
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [businesses.other])
  await inside(async () => {
    const c = db(), campaign = (id: string) => c.campaign.create({ data: { id, name: `Campaign ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', dailyBudget: '8.00', startDate: ago(90), externalCampaignId: `EXT-${id}`, biddingStrategy: 'LEGACY_FOR_SALES', status: 'ENABLED' } })
    for (const id of ['one', 'two']) await campaign(id)
    await c.userProfile.create({ data: { id: 'u-bea', displayName: 'Bea', email: 'bea@example.test' } })
    const rule = (id: string, data: object) => c.automationRule.create({ data: { id, name: `Rule ${id}`, domain: 'advertising', trigger: 'KEYWORD_PERFORMANCE', conditions: [{ field: 'spendCents', op: 'gt', value: 713 }], actions: [{ type: 'bid_down', percent: 10 }], enabled: true, dryRun: true, autonomyLevel: 'PROPOSE', evaluationCount: 40, matchCount: 3, lastEvaluatedAt: ago(0), createdAt: ago(30), ...data } })
    await rule('ready', {}); await rule('young', { createdAt: ago(3), evaluationCount: 2, matchCount: 0 }); await rule('alone', { autonomyLevel: 'AUTO', dryRun: false }); await rule('off', { enabled: false, autonomyLevel: 'OFF' })
    await rule('blocks', { actions: [{ type: 'add_negative_exact' }], trigger: 'SEARCH_TERM_WASTE' }); await rule('tells', { autonomyLevel: 'AUTO', dryRun: false, actions: [{ type: 'alert_operator' }] }); await rule('nowhere', { scopeCampaignId: 'gone' })
    const did = (userId: string, days: number) => c.advertisingActionLog.create({ data: { userId, actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: 't', payloadBefore: {}, payloadAfter: {}, amazonResponseStatus: 'SUCCESS', createdAt: ago(days) } })
    for (const d of [0, 0, 2]) await did('automation:alone', d); await did('automation:alone', 12); await did('automation:something-odd', 1); await did('user:u-bea', 0)
    const group = await c.rankScheduleGroup.create({ data: { id: 'week', name: 'Office hours', marketplace: 'IT', enabled: true } })
    await c.adSchedule.create({ data: { id: 'week-1', campaignId: 'one', name: 'x', enabled: true, groupId: group.id, windows: [], defaultTargetKey: 'top', lastEvaluatedAt: ago(0) } }); await did('automation:rank-defend-week-1', 0)
    await c.budgetSchedule.create({ data: { id: 'sale', name: 'Sale week', enabled: true, campaigns: [{ id: 'one' }, { id: 'two' }] } }); await c.budgetSchedule.create({ data: { id: 'over', name: 'Last year', enabled: true, neverExpire: false, endDate: ago(100), campaigns: [{ id: 'one' }] } })
    await c.autopilotPlan.create({ data: { id: 'goal', name: 'Sell more', marketplace: 'IT', campaignIds: ['two'], autonomy: 'SUGGEST', enabled: true, decisions: { create: [{ cycle: 'fast', module: 'bid', action: 'BID_LOWER', reason: 'x', status: 'PROPOSED' }] } } })
    await c.marketingAutomationState.create({ data: { channel: 'EBAY', globalMode: 'SUGGEST' } })
    await c.ebayAdsRule.create({ data: { id: 'eb', name: 'Rate down', enabled: true, mode: 'AUTOPILOT', marketplace: 'EBAY_DE', trigger: { scope: 'CPS_AD', all: [{ metric: 'ad_fees_cents', op: 'gt', threshold: 713 }] }, action: { type: 'adjust_ad_rate' }, lastEvaluatedAt: ago(0), guardrails: { maxActionsPerRun: 5 } } })
    await c.ebayAdsProposal.create({ data: { ruleId: 'eb', kind: 'adjust_ad_rate', entityRef: {}, proposedAction: {}, proposedKey: 'a', status: 'PENDING' } }); await c.ebayAdsProposal.create({ data: { ruleId: 'eb', kind: 'adjust_ad_rate', entityRef: {}, proposedAction: {}, proposedKey: 'b', status: 'APPLIED', decidedBy: 'automation', decidedAt: ago(0) } })
  })
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { const r = request as unknown as { __rbacResolved: object; authUser: object }; r.__rbacResolved = who; r.authUser = { id: 'u-bea' }; withWorkspace(context(), () => done()) })
  await app.register((await import('./advertising-room.routes.js')).default, { prefix: '/api' }); await app.ready()
}, 300_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() }, 60_000)

describe('one list for both shops', () => {
  it('has the rules, the plans, the goals and the engines, each with the step a person set', async () => {
    await dials({ autonomy: 'AUTO', halted: false }); const r = await room(), at = (id: string) => one(r, id)
    expect(r.unread).toEqual([]); expect(r.campaigns).toBe(2)
    expect(['rule:alone', 'rule:ready', 'rule:off', 'ebay:eb', 'plan:week', 'schedule:sale', 'schedule:over', 'goal:goal'].map((id) => [id, at(id).step, at(id).job])).toEqual([
      ['rule:alone', 'AUTO', 'bids'], ['rule:ready', 'ASK', 'bids'], ['rule:off', 'OFF', 'bids'], ['ebay:eb', 'AUTO', 'bids'], ['plan:week', 'AUTO', 'hours'], ['schedule:sale', 'AUTO', 'budgets'], ['schedule:over', 'OFF', 'budgets'], ['goal:goal', 'ASK', 'goals']])
    // The row of an engine whose plans stand in the list by themselves is not a second line for the same thing.
    expect(at('engine:rank-defend')).toMatchObject({ switchedAt: 'engine', key: 'rank-defend' }); expect(at('engine:budget-schedules')).toBeUndefined(); expect(at('engine:anomaly-guard')).toMatchObject({ switchedAt: 'fixed', steps: [] }); expect(at('engine:auto-undo')).toMatchObject({ step: 'WATCH', switchedAt: 'engine' }); expect(at('engine:auto-undo').steps).not.toContain('AUTO')
  })
  it('says why Auto is closed, who is ready for it, and what is wrong', async () => {
    const r = await room(), at = (id: string) => one(r, `rule:${id}`)
    expect(at('ready')).toMatchObject({ ready: true, closed: null, steps: ['OFF', 'WATCH', 'ASK', 'AUTO'] }); expect(at('young')).toMatchObject({ ready: false, steps: ['OFF', 'WATCH', 'ASK'], closed: { why: 'proof', daysLeft: 11 } })
    expect(at('blocks')).toMatchObject({ job: 'blocks', steps: ['OFF', 'WATCH', 'ASK'], closed: { why: 'no_words' } }); expect(r.noWords).toBe(true); expect(at('nowhere')).toMatchObject({ trouble: 'no_campaign', reach: { n: 0 } }); expect(at('tells')).toMatchObject({ onlyTells: true, job: 'guards' })
    expect(one(r, 'ebay:eb')).toMatchObject({ channel: 'ebay', market: 'DE', steps: ['OFF', 'ASK', 'AUTO'], closed: { why: 'no_watch' }, waits: 1, week: 1 })
  })
  it('a rule on Auto whose own switch says "ask" is on Ask me; Auto stays closed only where a step saved here cannot open that switch', async () => {
    const make = (id: string, actions: object[], level: string) => db().automationRule.create({ data: { id, name: id, domain: 'advertising', trigger: 'KEYWORD_PERFORMANCE', conditions: [], actions, enabled: true, dryRun: level !== 'AUTO', autonomyLevel: level, evaluationCount: 40, matchCount: 3, lastEvaluatedAt: ago(0), createdAt: ago(30) } as never })
    await inside(async () => { for (const level of ['AUTO', 'OBSERVE', 'PROPOSE']) { await make(`own-${level}`, [{ type: 'budget', control: 'manual', op: 'incPct', value: 10 }], level); await make(`neg-${level}`, [{ type: 'negative-targeting', control: 'manual' }], level) } })
    try {
      const r = await room()
      for (const level of ['AUTO', 'OBSERVE', 'PROPOSE']) { const own = one(r, `rule:own-${level}`), neg = one(r, `rule:neg-${level}`); expect([level, own.step, own.closed?.why === 'said', neg.step, neg.steps, neg.closed?.why, neg.ready]).toEqual([level, 'ASK', false, 'ASK', ['OFF', 'ASK'], 'said', false]) }
    } finally { await inside(() => db().automationRule.deleteMany({ where: { OR: [{ id: { startsWith: 'own-' } }, { id: { startsWith: 'neg-' } }] } })) }
  })
  it('counts the changes of 7 days for each, by day for each job, and shows a writer that nobody can switch', async () => {
    const r = await room(); expect(one(r, 'rule:alone').week).toBe(3); expect(one(r, 'plan:week').week).toBe(1); expect(one(r, 'goal:goal').waits).toBe(1)
    const bids = r.jobs.find((j) => j.job === 'bids')!.days!; expect(bids).toHaveLength(7); expect([bids[6], bids[4]]).toEqual([3, 1]); expect(r.jobs.find((j) => j.job === 'claude')!.days).toBeNull()
    expect(one(r, 'seen:automation:something-odd')).toMatchObject({ kind: 'seen', job: 'guards', week: 1, steps: [] }); expect(r.helpers.some((h) => h.id.includes('u-bea'))).toBe(false)
  })
  it('the switch of a shop holds its own helpers only; a stop says who and why', async () => {
    await dials({ autonomy: 'AUTO', halted: true, haltReason: 'too much', haltedBy: 'user:u-bea', haltedAt: new Date() }); const r = await room()
    expect(r.amazon).toMatchObject({ step: 'AUTO', stopped: true, by: 'Bea', why: 'too much', bySelf: false, test: true }); expect(r.ebay).toMatchObject({ step: 'ASK', stopped: false })
    expect(nowOf(one(r, 'rule:alone'), 'AUTO', r.amazon)).toEqual({ step: 'OFF', held: 'stopped' }); expect(nowOf(one(r, 'ebay:eb'), 'AUTO', r.ebay)).toEqual({ step: 'ASK', held: 'dial_ask' })
    await dials({ halted: true, haltedBy: 'auto:anomaly-guard' }); expect((await room()).amazon).toMatchObject({ bySelf: true, by: null }); await dials({ halted: false, haltedBy: null, haltReason: null })
  })
})
describe('the window of one', () => {
  it('a rule: its way to Auto, its own limits, where it may act', async () => {
    const { body } = await get('helper?id=rule:young'); expect(body).toMatchObject({ id: 'rule:young', proof: { days: 3, daysNeeded: 14, checks: 2, checksNeeded: 10, finds: 0, findsNeeded: 1 }, runs: { count: 0, days: 14 }, scope: { market: null, picked: null } }); expect(body.limits.map((l: { key: string }) => l.key)).toEqual(['changes_day', 'looks_day', 'one_change', 'spend_day'])
  })
  it('a rule of eBay and an engine; a plan has its own page; what is not there is 404', async () => {
    expect((await get('helper?id=ebay:eb')).body.limits[0]).toMatchObject({ key: 'changes_look', value: 5 }); expect((await get('helper?id=engine:rank-defend')).body).toMatchObject({ job: 'ad-rank-defend', runs: { count: 0 } })
    for (const id of ['plan:week', 'rule:nobody', 'ebay:nobody', 'engine:nothing', 'odd']) expect((await get(`helper?id=${id}`)).status, id).toBe(404)
  }, 120_000) // the first engine loads the list of all jobs
})
it('own bid limits and locks: only the campaigns that have one, with who locked it', async () => {
  await inside(async () => { await db().campaign.update({ where: { id: 'one' }, data: { dynamicBidding: { cpcCeiling: { enabled: true, multiple: 2 } }, pinBudget: true, pinnedBy: 'user:u-bea', pinnedAt: new Date('2026-05-01T08:00:00Z'), pinNote: 'agreed' } }); await db().campaign.update({ where: { id: 'two' }, data: { dynamicBidding: { cpcCeiling: { enabled: false, multiple: 2 } } } }) })
  expect((await get('campaigns')).body).toEqual({ own: { one: 2 }, locks: { one: { by: 'Bea', at: '2026-05-01T08:00:00.000Z', note: 'agreed' } } })
  here = 'other'; expect((await get('campaigns')).body).toEqual({ own: {}, locks: {} }); here = 'own'
})
it('the next 24 hours: the plans that change something, when each helper looks, and none of another business', async () => {
  const { body } = await get('next'); expect(body.unread).toEqual([]); expect(body.hours).toHaveLength(24)
  expect(body.looks.map((l: { id: string }) => l.id)).toEqual(expect.arrayContaining(['rule:ready', 'ebay:eb', 'engine:rank-defend'])); expect(body.looks.find((l: { id: string }) => l.id === 'rule:ready')).toMatchObject({ fires: 96 }); expect(body.looks.some((l: { id: string }) => l.id === 'rule:off')).toBe(false)
  here = 'other'; const other = (await get('next')).body; expect(other.lines).toEqual([]); expect(other.looks.some((l: { id: string }) => /^(rule|ebay):/.test(l.id))).toBe(false); here = 'own'
})
it('another business sees none of it', async () => {
  here = 'other'; const r = await room(); expect(r.helpers.filter((h) => h.madeBy === 'person')).toEqual([]); expect(r.campaigns).toBe(0); expect((await get('helper?id=rule:ready')).status).toBe(404); expect((await get('helper?id=ebay:eb')).status).toBe(404); here = 'own'
})
it('who may not see the money of the ads gets the list without the amounts of a rule', async () => {
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); who = NO_MONEY; const r = await get('helpers'); expect(withoutTimes(JSON.stringify(r.body))).not.toContain('713'); expect(one(r.body, 'rule:ready')).toMatchObject({ name: 'Rule ready', rule: { conditions: null } })
  who = { isOwner: false, permissions: new Set<string>([FEATURES.adsView, FIELDS.financialsAdspendView]) }; expect(withoutTimes(JSON.stringify((await get('helpers')).body))).toContain('713'); who = OWNER; vi.unstubAllEnvs()
  for (const p of ['helpers', 'helper', 'campaigns', 'next']) expect(permissionForRoute('GET', `/api/advertising/room/${p}`)).toBe(FEATURES.adsView)
})
