/**
 * Analytics on PGlite with the production schema and the real rights: the market of a week, one search, the searches where two of our
 * campaigns show the same product, and "Stop the second" as one request of the person who pressed. Every name and number is made up.
 */
import { randomUUID } from 'node:crypto'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AdsClashesAnswer, AdsMarketAnswer, AdsSearchAnswer } from '@nexus/shared/ads-insight'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../test-support/formula-database.js'
import { withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, p) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[p as string] }) }
})
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, readinessQueue: queue, agentPlanQueue: null,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}), getRedisRuntimeStatus: () => ({ configured: true, status: 'ready' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: { connection: null },
  }
})
vi.mock('../lib/auth/audit.js', () => ({ writeAuthAudit: vi.fn(async () => undefined) }))
vi.mock('../services/outbound-destination.js', async (original) => ({ ...(await original<object>()), resolveDestinations: async (_db: unknown, rows: unknown[]) => rows.map(() => ({ connectionId: null, reason: 'NO_ACCOUNT' })) }))

const A = 'insight_alpha', business = { workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, inA = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const OWNER = [FEATURES.adsView, FEATURES.adsCampaignsManage, FEATURES.adsBidsEdit, FEATURES.adsAutomationManage, FIELDS.financialsAdspendView, FIELDS.financialsRevenueView, FEATURES.aiRun]
let permissions = new Set<string>(OWNER), app: FastifyInstance, userId = ''
const DAY = 86_400_000, ago = (n: number) => new Date(Date.now() - n * DAY), key = (d: Date) => d.toISOString().slice(0, 10)
/** The Sunday `n` weeks before the last whole week. */
const sunday = (n: number) => { const d = new Date(); d.setUTCHours(0, 0, 0, 0); return new Date(+d - (d.getUTCDay() + 7 * (n + 1)) * DAY) }
const db = () => database.client

const sqp = (n: number, term: string, asin: string, all: number, parts: [number, number, number, number], more: object = {}) => {
  const of = (size: number, p: number) => ({ size, ours: Math.round(size * p) }), v = of(all, parts[0]), c = of(all / 20, parts[1]), k = of(all / 100, parts[2]), o = of(all / 200, parts[3])
  return { marketplace: 'IT', reportPeriod: 'WEEK', startDate: sunday(n), searchQuery: term, asin, searchQueryVolume: all / 20, impressionsTotal: v.size, impressionsBrand: v.ours, clicksTotal: c.size, clicksBrand: c.ours, cartAddsTotal: k.size, cartAddsBrand: k.ours, purchasesTotal: o.size, purchasesBrand: o.ours, ...more }
}
/** One campaign with one ad group, its products and its keywords, each with 30 days of numbers. */
async function campaign(id: string, skus: string[], words: Array<{ term: string; match: string; clicks: number; spend: number; sales: number; bid?: number }>, more: object = {}) {
  await db().campaign.create({ data: { id, name: `Campaign ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', startDate: ago(90), dailyBudget: 10, dailyBudgetCurrency: 'EUR', externalCampaignId: `x-${id}`, dynamicBidding: { targetAcos: 0.3 }, ...more } as never })
  await db().adGroup.create({ data: { id: `g-${id}`, campaignId: id, name: 'Group', externalAdGroupId: `xg-${id}`, defaultBidCents: 40 } as never })
  for (const sku of skus) await db().adProductAd.create({ data: { adGroupId: `g-${id}`, sku, asin: `B0${sku.padEnd(8, 'X')}`, externalAdId: `xa-${id}-${sku}` } as never })
  for (const [i, w] of words.entries()) {
    const target = `t-${id}-${i}`
    await db().adTarget.create({ data: { id: target, adGroupId: `g-${id}`, kind: 'KEYWORD', expressionType: w.match, expressionValue: w.term, externalTargetId: `x${target}`, bidCents: w.bid ?? 50 } as never })
    await db().amazonAdsDailyPerformance.create({ data: { profileId: 'p', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', currencyCode: 'EUR', date: ago(5), entityType: 'AD_TARGET', entityId: `x${target}`, localEntityId: target, costMicros: BigInt(w.spend * 10_000), clicks: w.clicks, impressions: w.clicks * 50, sales7dCents: w.sales, orders7d: w.sales ? 2 : 0, reportRunId: 'r', reportedAt: ago(4) } as never })
    await db().amazonAdsSearchTerm.create({ data: { profileId: 'p', marketplace: 'IT', adProduct: 'SPONSORED_PRODUCTS', date: ago(5), campaignId: `x-${id}`, adGroupId: `xg-${id}`, query: w.term, impressions: w.clicks * 50, clicks: w.clicks, costMicros: BigInt(w.spend * 10_000), currencyCode: 'EUR', sales7dCents: w.sales, orders7d: w.sales ? 2 : 0 } as never })
  }
}

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1'); vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
  await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
  userId = (await db().userProfile.create({ data: { email: `${randomUUID()}@example.test`, status: 'active', displayName: 'Ina Insight' } })).id
  await inA(async () => {
    const role = await db().role.create({ data: { key: `INS_${randomUUID().slice(0, 8)}`, name: 'Ads owner', description: 'test', permissions: OWNER, isSystem: false } })
    await db().userRole.create({ data: { userId, roleId: role.id } })
    const member = await db().workspaceMembership.create({ data: { workspaceId: A, userId, status: 'active' } })
    await db().workspaceMemberRole.create({ data: { membershipId: member.id, roleId: role.id } })
    await db().adsAutomationState.create({ data: { id: 'singleton', autonomy: 'AUTO' } })
    await db().amazonAdsConnection.create({ data: { profileId: 'P-IT', marketplace: 'IT', region: 'EU', mode: 'sandbox', isActive: true, accountLabel: 'test' } as never })
    for (const [id, sku, parentId] of [['lamp', 'LAMP', null], ['lamp-red', 'LAMPRED', 'lamp'], ['chair', 'CHAIR', null]] as const) await db().product.create({ data: { id, sku, name: `The ${id}`, basePrice: 20, parentId, amazonAsin: `B0${sku.padEnd(8, 'X')}` } as never })
    await campaign('wide', ['LAMPRED'], [{ term: 'red lamp', match: 'BROAD', clicks: 40, spend: 800, sales: 8_000 }, { term: 'desk lamp', match: 'EXACT', clicks: 30, spend: 900, sales: 1_000 }])
    await campaign('second', ['LAMP'], [{ term: 'red lamp', match: 'BROAD', clicks: 30, spend: 600, sales: 0 }, { term: 'desk lamp', match: 'EXACT', clicks: 30, spend: 300, sales: 3_000 }])
    await campaign('chairs', ['CHAIR'], [{ term: 'red lamp', match: 'BROAD', clicks: 5, spend: 50, sales: 0 }])
    await campaign('asleep', ['CHAIR'], [{ term: 'garden chair', match: 'EXACT', clicks: 0, spend: 0, sales: 0 }], { status: 'PAUSED' })
    await db().adTarget.create({ data: { id: 'neg', adGroupId: 'g-wide', kind: 'KEYWORD', expressionType: 'EXACT', isNegative: true, expressionValue: 'green lamp', externalTargetId: 'x-neg', bidCents: 0 } as never })
    await db().searchQueryPerformance.createMany({ data: [
      ...[0, 1, 2].flatMap((n) => [sqp(n, 'red lamp', 'B0LAMPREDX', 100_000, [0.1, 0.1, 0.1, 0.1]), sqp(n, 'red lamp', 'B0LAMPXXXX', 100_000, [0.02, 0.02, 0.02, 0.02]), sqp(n, 'desk lamp', 'B0LAMPREDX', 60_000, [0.03, 0.03, 0.03, 0.03]), sqp(n, 'garden chair', 'B0CHAIRXXX', 40_000, [0.01, 0.01, 0, 0]), sqp(n, 'green lamp', 'B0LAMPREDX', 20_000, [0.005, 0, 0, 0])]),
    ] as never })
  })
  const { rbacHook } = await import('../lib/auth/rbac-hook.js'), { registerCommandIdempotency } = await import('../lib/command-idempotency.js')
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => { Object.assign(request as unknown as Record<string, unknown>, { __sessionLoaded: true, authUser: { id: userId, email: 'ina@example.test', displayName: 'Ina Insight' }, __rbacResolved: { isOwner: false, permissions }, workspace: business }); withWorkspace(business, done) })
  app.addHook('preHandler', rbacHook); registerCommandIdempotency(app)
  await app.register((await import('./advertising-insight.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./advertising-today.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await database?.close() })
beforeEach(() => { permissions = new Set(OWNER) })

const get = async <T>(path: string, status = 200): Promise<T> => { const r = await app.inject({ method: 'GET', url: `/api/advertising/insight/${path}` }); expect(r.statusCode, r.body).toBe(status); return r.json() }
const post = async (path: string, payload: object) => { const r = await app.inject({ method: 'POST', url: `/api/advertising/${path}`, payload }); return { status: r.statusCode, body: r.json() } }

describe('GET /advertising/insight/market', () => {
  it('every search of the newest whole week: our part at each step, our keywords, our ads and what to do', async () => {
    const a = await get<AdsMarketAnswer>('market?markets=IT'), row = (w: string) => a.rows.find((r) => r.word === w)!
    expect([a.week, a.rows.map((r) => r.word)]).toEqual([key(sunday(0)), ['red lamp', 'desk lamp', 'garden chair', 'green lamp']])
    expect(row('red lamp')).toMatchObject({ id: 'IT|red lamp', volume: 5_000, keywords: 3, campaigns: 3, products: 2, best: 'B0LAMPREDX', state: 'win', act: 'follow', ads: { clicks: 75, orders: 2, spendCents: 1_450, salesCents: 8_000 }, goalPct: 30, away: null })
    expect(row('red lamp').parts.map((p) => +p!.toFixed(3))).toEqual([0.12, 0.12, 0.12, 0.12])
    // 1,200 for 4,000 is 30%: not over the goal. Seen little, and a keyword runs: raise.
    expect(row('desk lamp')).toMatchObject({ state: 'low', act: 'raise', keywords: 2 })
    // Its only keyword is off: nobody bids on it now.
    expect(row('garden chair')).toMatchObject({ state: 'unseen', act: 'make', keywords: 0, off: 1 })
    expect(row('green lamp')).toMatchObject({ act: 'make', blocked: 1 })
    expect(a.products.B0LAMPREDX).toMatchObject({ id: 'lamp-red', family: 'lamp', name: 'The lamp-red' })
  })
  it('the whole market of the week is one sum, each search once, with the twelve weeks behind it', async () => {
    const { markets: [m] } = await get<AdsMarketAnswer>('market?markets=IT')
    expect(m!.weeks).toHaveLength(12)
    expect(m!.weeks.at(-1)).toMatchObject({ week: key(sunday(0)), state: 'full', searches: 4 })
    expect(m!.weeks.at(-1)!.steps[0]).toEqual({ ours: 12_000 + 1_800 + 400 + 100, all: 220_000 })
    expect(m!.weeks[0]).toMatchObject({ state: 'none', searches: 0, steps: [] })
    expect([m!.counted, m!.advertised, m!.currency]).toEqual([3, 3, 'EUR'])
  })
  it('a market without a report says so, and another week can be asked for', async () => {
    expect(await get('market?markets=DE')).toMatchObject({ week: null, rows: [], markets: [] })
    expect((await get<AdsMarketAnswer>(`market?markets=IT&week=${key(sunday(2))}`)).week).toBe(key(sunday(2)))
  })
  it('"Not for me" is kept, comes back with the row, and is taken away again; the page of the alerts does not show it', async () => {
    const say = (state: string) => post('today/marks', { state, items: [{ key: 'search:IT|desk lamp', title: 'desk lamp' }] }), away = async () => (await get<AdsMarketAnswer>('market?markets=IT')).rows.find((r) => r.word === 'desk lamp')!.away
    expect((await say('away')).status).toBe(200)
    expect(await away()).toMatchObject({ by: 'Ina Insight', until: null })
    const { marksNow } = await import('../services/advertising/today/marks.js')
    expect((await inA(() => marksNow())).quiet).toEqual([])
    await say('open')
    expect(await away()).toBeNull()
  })
  it('without the right to see money no amount leaves the server, and what to do still stands there', async () => {
    permissions = new Set([FEATURES.adsView])
    const a = await get<AdsMarketAnswer>('market?markets=IT')
    expect(JSON.stringify(a)).not.toMatch(/spendCents|salesCents|bidCents|acosPct/)
    expect(a.rows[0]!.act).toBe('follow')
    permissions = new Set()
    await get('market', 403)
  })
})

it('GET /advertising/insight/search: its weeks, our keywords with what they sold, and where it is blocked', async () => {
  const a = await get<AdsSearchAnswer>('search?market=IT&word=Red%20Lamp')
  expect(a.weeks.slice(-3).map((w) => [w.state, w.seen, w.bought])).toEqual([['full', 0.12, 0.12], ['full', 0.12, 0.12], ['full', 0.12, 0.12]])
  expect(a.lines.map((l) => [l.campaign.id, l.clicks, l.spendCents, l.salesCents, l.acosPct, l.state])).toEqual([['wide', 40, 800, 8_000, 10, 'runs'], ['second', 30, 600, 0, null, 'runs'], ['chairs', 5, 50, 0, null, 'runs']])
  expect((await get<AdsSearchAnswer>('search?market=IT&word=green%20lamp')).blockedIn).toEqual([{ id: 'wide', name: 'Campaign wide' }])
})

describe('we against ourselves', () => {
  const RED = 'IT|BROAD|lamp|red lamp', DESK = 'IT|EXACT|lamp|desk lamp'
  it('the same product in the same search, the most money first; another product in it is no rival', async () => {
    const a = await get<AdsClashesAnswer>('clashes?markets=IT')
    expect(a.clashes.map((c) => [c.id, c.stay, c.clear, c.secondCents, c.sides.map((s) => s.campaign.id).sort()])).toEqual([[DESK, 'second', 'clear', 900, ['second', 'wide']], [RED, 'wide', 'clear', 600, ['second', 'wide']]])
    expect(a.totals).toEqual([{ market: 'IT', currency: 'EUR', clashes: 2, clear: 2, campaigns: 2, twoPortfolios: 0, spentCents: 2_600, secondCents: 1_500 }])
  })
  it('one press: a block for the wide keyword, the lowest bid for the exact one, one request of this person that waits its seconds; nothing is written yet', async () => {
    const before = await inA(() => db().adTarget.count())
    const { status, body } = await post('insight/clashes/stop', { items: [{ id: RED, stay: 'wide', how: 'block' }, { id: DESK, stay: 'second', how: 'low' }, { id: 'IT|EXACT|lamp|gone', stay: 'x', how: 'low' }] })
    expect(status, JSON.stringify(body)).toBe(202)
    expect(body.said).toEqual([{ id: RED, ok: true, changes: 1 }, { id: DESK, ok: true, changes: 1 }, { id: 'IT|EXACT|lamp|gone', ok: false, changes: 0, why: expect.stringContaining('not there any more') }])
    expect(body.approve).toEqual({ ok: true })
    expect(Date.parse(body.executeAfter)).toBeGreaterThan(Date.now())
    expect(await inA(() => db().adTarget.count())).toBe(before)
    const steps = await inA(() => db().agentPlanStep.findMany({ where: { approvalId: body.changeSetId }, orderBy: { position: 'asc' }, select: { toolName: true } }))
    expect(steps.map((s) => s.toolName)).toEqual(['add-negative-targets', 'bulk-ad-bid-change'])
    // Stopped in time: it waits for a yes again, and the page closes it.
    const { undoScheduledApproval } = await import('../services/agent-fleet/approval-inbox.service.js'), { requestPrincipal } = await import('../services/agents/call-tool.js')
    const person = await inA(() => requestPrincipal({ authUser: { id: userId }, workspace: business, __rbacResolved: { isOwner: false, permissions } } as never))
    expect(await inA(() => undoScheduledApproval({ id: body.changeSetId, actor: person }))).toMatchObject({ ok: true })
    expect((await post('insight/clashes/drop', { approvalId: body.changeSetId })).body).toEqual({ ok: true })
    expect((await inA(() => db().agentApproval.findUniqueOrThrow({ where: { id: body.changeSetId } }))).status.toLowerCase()).toBe('rejected')
  })
  it('an exact keyword is never blocked on its own words, and another request is not closed from here', async () => {
    const { status, body } = await post('insight/clashes/stop', { items: [{ id: DESK, stay: 'second', how: 'block' }] })
    expect([status, body.error]).toEqual([400, 'This is an exact keyword: a block would kill it. Set the lowest bid instead'])
    expect((await post('insight/clashes/drop', { approvalId: 'made-up' })).status).toBe(409)
  })
  it('"Leave it so" is kept, and the numbers above leave it out', async () => {
    await post('today/marks', { state: 'left', items: [{ key: `clash:${RED}` }] })
    const a = await get<AdsClashesAnswer>('clashes?markets=IT')
    expect([a.clashes.find((c) => c.id === RED)!.left, a.totals[0]!.clear]).toEqual([{ at: expect.any(String), by: 'Ina Insight' }, 1])
    await post('today/marks', { state: 'open', items: [{ key: `clash:${RED}` }] })
  })
  it('who may only look sends nothing', async () => {
    permissions = new Set([FEATURES.adsView])
    expect((await post('insight/clashes/stop', { items: [{ id: RED, stay: 'wide', how: 'block' }] })).status).toBe(403)
  })
})
