/**
 * C5 (2026-10-10) — the engines' suggestions for what runs, and the Owner keeps control (ads-recommendations.service.ts),
 * on PGlite with the production schema. The bid optimiser, the harvester, pacing and the retail check are stand-ins whose
 * lines the test sets (each names a real campaign, target or Amazon campaign id); share of voice, the mutes, the bid
 * brain's enrollments and the feed's scope are the real ones; who holds a product brain's levers is a stand-in (the real
 * resolver is proven in brain/lever-owners and the real-PG suites).
 *
 *   target     a bid line toward no target he set (the 30 % fallback) is left out; one toward his campaign target stays
 *   running    a paused campaign gets no negative and no graduation line
 *   levers     no line on a lever a product's brain owns (negatives) or the bid brain runs (keyword bids)
 *   sov        share of voice per market: the same query in IT and DE is not "2 campaigns competing"; only enabled
 *              campaigns count in the running scope; a mute of the query made before C5 still hides it
 *   market     a market he muted (mute-ad-recommendations with markets) has no line; unmute brings them back
 *   all        scope all lists every line, each one the running scope leaves out saying why; leftOut counts them
 * Values are made up (public repo).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, p) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), p) }) }
})
// The tool registry loads the queues: a stub (nothing here enqueues).
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true, workersOff: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    readinessQueue: queue, agentPlanQueue: null, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'not-initialized' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})

const h = vi.hoisted(() => ({ bids: [] as unknown[], negatives: [] as unknown[], graduations: [] as unknown[], owners: new Map<string, unknown>() }))
vi.mock('./ads-bid-optimizer.service.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  previewBidOptimization: async () => ({ targetAcos: 0.3, profitMode: false, bayesian: false, proposals: h.bids, held: [], waiting: [] }),
}))
vi.mock('./ads-harvest.service.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  previewHarvest: async () => ({ negatives: h.negatives, graduations: h.graduations, criteria: { from: 'strategy', defaults: { windowDays: 30, minSpendCents: 500, minOrders: 2 }, strategy: [] }, protectedAsins: [] }),
}))
vi.mock('./ads-budget-pacing.service.js', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), previewPacing: async () => ({ targetRoas: 3, proposals: [] }) }))
vi.mock('./ads-retail-readiness.service.js', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), analyzeRetailReadiness: async () => ({ campaigns: [] }) }))
vi.mock('./brain/lever-owners.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  anyBrainEnrolled: async () => true,
  campaignLeverOwners: async (ids: string[]) => new Map(ids.filter((id) => h.owners.has(id)).map((id) => [id, h.owners.get(id)])),
}))

const { applyRecommendation, buildRecommendations, recommendationsWithoutMoney, stakeWords } = await import('./ads-recommendations.service.js')
const { muteMarkets, unmuteMarkets, muteRecommendations, unmuteRecommendations } = await import('./ads-recommendation-mutes.service.js')
const { getTool } = await import('../agents/tool-registry.js')

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const feed = (opts: Parameters<typeof buildRecommendations>[0] = {}) => inside(() => buildRecommendations(opts))
const idsOf = (f: { recommendations: Array<{ id: string }> }) => f.recommendations.map((r) => r.id).sort()

/** A campaign with one ad group and one keyword; `target` = his own campaign target ACoS (a fraction). */
async function campaign(id: string, market: string, status: string, target?: number) {
  await db().campaign.create({
    data: {
      id, name: id, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: market, externalCampaignId: `EXT-${id}`, status, dailyBudget: '10.00',
      startDate: new Date('2026-01-01T00:00:00Z'), dynamicBidding: target ? { targetAcos: target } : {},
    },
  })
  await db().adGroup.create({ data: { id: `${id}-g`, campaignId: id, name: `${id}-g`, externalAdGroupId: `EXT-${id}-g`, defaultBidCents: 40 } })
  await db().adTarget.create({ data: { id: `${id}-t`, adGroupId: `${id}-g`, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `${id} kw`, bidCents: 50 } })
}
const proposal = (targetId: string, targetSource: string, targetAcosUsed: number) => ({
  targetId, expression: `${targetId} kw`, matchType: 'EXACT', currentBidCents: 50, proposedBidCents: 40, deltaCents: -10, acos: 0.6,
  spendCents: 600, salesCents: 1000, clicks: 12, reason: 'ACOS above target', targetAcosUsed, targetBasis: targetSource, targetSource,
})
const term = (query: string, campaignId: string, market: string, orders = 0) => ({
  query, externalCampaignId: `EXT-${campaignId}`, externalAdGroupId: `EXT-${campaignId}-g`, impressions: 400, clicks: 15, costCents: 900, orders, salesCents: orders * 2000, market,
})
async function searchTerm(query: string, campaignId: string, market: string, extra: { impressions?: number; clicks?: number; costMicros?: bigint } = {}) {
  await db().amazonAdsSearchTerm.create({
    data: {
      profileId: `P-${market}`, marketplace: market, adProduct: 'SPONSORED_PRODUCTS', date: new Date(Date.now() - 3 * 86_400_000), campaignId: `EXT-${campaignId}`,
      adGroupId: `EXT-${campaignId}-g`, query, impressions: extra.impressions ?? 300, clicks: extra.clicks ?? 6, costMicros: extra.costMicros ?? 3_000_000n, currencyCode: 'EUR',
    },
  })
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    for (const [code, currency] of [['IT', 'EUR'], ['DE', 'EUR'], ['UK', 'GBP']]) await db().marketplace.create({ data: { channel: 'AMAZON', code, name: `AMAZON ${code}`, region: 'EU', currency, language: 'en' } })
    await campaign('it-on', 'IT', 'ENABLED', 0.25)
    await campaign('de-on', 'DE', 'ENABLED')
    await campaign('it-off', 'IT', 'PAUSED')
    await campaign('uk-on', 'UK', 'ENABLED', 0.25)
    await campaign('it-brain', 'IT', 'ENABLED', 0.25)
    await db().bidBrainEnrollment.create({ data: { campaignId: 'it-brain', marketplace: 'IT', mode: 'LIVE', enrolledBy: 'user:owner' } })
    // The same query in two markets; a query two enabled IT campaigns share; one an enabled and a paused IT campaign share.
    await searchTerm('jacket', 'it-on', 'IT')
    await searchTerm('jacket', 'de-on', 'DE')
    await searchTerm('two live', 'it-on', 'IT')
    await searchTerm('two live', 'it-brain', 'IT')
    await searchTerm('live and paused', 'it-on', 'IT')
    await searchTerm('live and paused', 'it-off', 'IT')
  })
}, 180_000)
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })
beforeEach(() => {
  vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live')
  h.bids = [proposal('it-on-t', 'campaign', 0.25), proposal('de-on-t', 'flat', 0.3), proposal('it-brain-t', 'campaign', 0.25)]
  h.negatives = [term('waste it', 'it-on', 'IT'), term('waste paused', 'it-off', 'IT'), term('waste brain', 'it-brain', 'IT'), term('waste de', 'de-on', 'DE')]
  h.graduations = [term('winner paused', 'it-off', 'IT', 4), term('winner it', 'it-on', 'IT', 4)]
  h.owners = new Map([['it-brain', { campaignId: 'it-brain', name: 'it-brain', market: 'IT', levers: { negatives: { kind: 'owned', productId: 'prod-jacket', market: 'IT', why: 'its negatives lever is AUTO' } } }]])
})

describe('C5 — the running scope (the default)', () => {
  it('bids only toward a target he set, only for running campaigns, never on a lever a brain holds', async () => {
    const f = await feed()
    expect(f.scope).toBe('running')
    const ids = idsOf(f)
    // bid: IT toward his campaign target stays; DE (the 30 % fallback) and the bid brain's campaign are left out.
    expect(ids.filter((id) => id.startsWith('bid:'))).toEqual(['bid:it-on-t'])
    // negatives and graduations: the paused campaign's and the brain-owned negatives are left out.
    expect(ids.filter((id) => id.startsWith('neg:') || id.startsWith('grad:'))).toEqual(['grad:EXT-it-on-g:winner it', 'neg:EXT-de-on-g:waste de', 'neg:EXT-it-on-g:waste it'])
    expect(f.leftOut).toEqual({ total: 5, byReason: { noTargetSetByYou: 1, leverHeld: 2, notEnabled: 2 } })
  })

  it('share of voice per market: the same query in IT and DE is not two campaigns competing; only enabled campaigns count', async () => {
    const sov = (await feed()).recommendations.filter((r) => r.category === 'sov')
    expect(sov.map((r) => r.id)).toEqual(['sov:cannib:IT:two live'])
    expect(sov[0].title).toBe('2 campaigns competing on “two live” in IT')
    // scope all: every campaign of the market counts — the paused one too; still never across markets.
    const all = (await feed({ scope: 'all' })).recommendations.filter((r) => r.category === 'sov' && r.id.startsWith('sov:cannib:')).map((r) => r.id).sort()
    expect(all).toEqual(['sov:cannib:IT:live and paused', 'sov:cannib:IT:two live'])
  })

  it('a mute of the query made before C5 (no market) still hides its line in every market', async () => {
    await inside(() => muteRecommendations([{ id: 'sov:cannib:two live', label: 'old mute' }], 'user:owner', 'test'))
    expect(idsOf(await feed()).some((id) => id.startsWith('sov:'))).toBe(false)
    expect((await feed({ includeMuted: true })).recommendations.map((r) => r.id)).toContain('sov:cannib:IT:two live')
    await inside(() => unmuteRecommendations(['sov:cannib:two live']))
  })

  it('a market he muted has no line; unmuted, its lines come back', async () => {
    await inside(() => muteMarkets(['DE'], 'user:owner', 'DE is dormant'))
    const f = await feed()
    expect(idsOf(f).some((id) => id.includes('de-on'))).toBe(false)
    expect(f.mutedMarkets).toEqual(['DE'])
    expect(f.leftOut?.byReason.marketMuted).toBe(2) // its negative, and its bid line (no target he set either: the mute is named first)
    await inside(() => unmuteMarkets(['DE']))
    expect(idsOf(await feed())).toContain('neg:EXT-de-on-g:waste de')
  })
})

describe('for a page', () => {
  it('🔴 only ads that a page can change, and each new bid inside the limits of the person; Claude\'s tools still get every line', async () => {
    await inside(async () => {
      await db().campaign.create({ data: { id: 'it-sb', name: 'it-sb', type: 'SB', adProduct: 'SPONSORED_BRANDS', marketplace: 'IT', externalCampaignId: 'EXT-it-sb', status: 'ENABLED', dailyBudget: '10.00', startDate: new Date('2026-01-01T00:00:00Z'), dynamicBidding: { targetAcos: 0.25 } } })
      await db().adGroup.create({ data: { id: 'it-sb-g', campaignId: 'it-sb', name: 'it-sb-g', defaultBidCents: 40 } })
      for (const [id, g] of [['sb-t', 'it-sb-g'], ['up-t', 'it-on-g'], ['at-t', 'it-on-g']]) await db().adTarget.create({ data: { id, adGroupId: g, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `${id} kw`, bidCents: 50 } })
      await db().campaign.update({ where: { id: 'it-on' }, data: { maxBidCents: 60, minBidCents: 45 } })
    })
    h.bids = [proposal('sb-t', 'campaign', 0.25), proposal('it-on-t', 'campaign', 0.25), { ...proposal('up-t', 'campaign', 0.25), proposedBidCents: 75, deltaCents: 25 }, { ...proposal('at-t', 'campaign', 0.25), currentBidCents: 45, proposedBidCents: 36, deltaCents: -9 }]; h.negatives = []; h.graduations = []
    const bids = (f: Awaited<ReturnType<typeof feed>>) => Object.fromEntries(f.recommendations.filter((r) => r.category === 'bid').map((r) => [r.id, [r.change!.nextCents, (r.apply!.payload as any).changes[0].proposedBidCents]]))
    const page = await feed({ pages: true }); expect(bids(page)).toEqual({ 'bid:it-on-t': [45, 45], 'bid:up-t': [60, 60] })
    expect(page.recommendations.find((r) => r.id === 'bid:up-t')!.detail).toContain('€0.50 → €0.60'); expect(page.leftOut).toEqual({ total: 2, byReason: { otherAds: 1, atOwnLimit: 1 } })
    // Amazon does not have it any more: its bid is refused at every send, so a page does not offer it.
    await inside(() => db().adTarget.update({ where: { id: 'up-t' }, data: { orphanedAt: new Date(), orphanReason: 'Amazon reports this entity no longer exists (keyword 1)' } })); expect(Object.keys(bids(await feed({ pages: true })))).toEqual(['bid:it-on-t']); await inside(() => db().adTarget.update({ where: { id: 'up-t' }, data: { orphanedAt: null, orphanReason: null } }))
    // Lowered yesterday: the same numbers would ask for it once more. Another direction is another question.
    await inside(async () => { for (const [entityId, from] of [['it-on-t', 60], ['up-t', 60]] as const) await db().campaignBidHistory.create({ data: { entityType: 'AD_TARGET', entityId, field: 'bid', oldValue: String(from), newValue: '50', changedBy: 'user:u1', changedAt: new Date(Date.now() - 86_400_000) } }) })
    const next = await feed({ pages: true }); expect([Object.keys(bids(next)), next.leftOut!.byReason.lately]).toEqual([['bid:up-t'], 1]); await inside(() => db().campaignBidHistory.deleteMany({}))
    expect(bids(await feed())).toEqual({ 'bid:sb-t': [40, 40], 'bid:it-on-t': [40, 40], 'bid:up-t': [75, 75], 'bid:at-t': [36, 36] })
    await inside(async () => { await db().campaign.update({ where: { id: 'it-on' }, data: { maxBidCents: null, minBidCents: null } }); await db().adTarget.deleteMany({ where: { id: { in: ['sb-t', 'up-t', 'at-t'] } } }); await db().adGroup.delete({ where: { id: 'it-sb-g' } }); await db().campaign.delete({ where: { id: 'it-sb' } }) })
  })
})

describe('a bid far over the highest one', () => {
  const bid = async () => (await inside(() => db().adTarget.findUniqueOrThrow({ where: { id: 'it-on-t' } }))).bidCents, set = (bidCents: number) => inside(() => db().adTarget.update({ where: { id: 'it-on-t' }, data: { bidCents } }))
  it('🔴 the page shows the limit, and the yes of a person sends exactly that; one step of a rule would stop above it and be refused', async () => {
    await inside(async () => {
      await db().campaign.update({ where: { id: 'it-on' }, data: { dynamicBidding: { targetAcos: 0.25, maxBidChangePct: 30 } } }); await db().adBidPolicy.create({ data: { grain: 'MARKET', scopeId: 'IT', label: 'Italy', maxBidCents: 70 } })
    })
    await set(129); h.bids = [{ ...proposal('it-on-t', 'campaign', 0.25), currentBidCents: 129, proposedBidCents: 60, deltaCents: -69 }]; h.negatives = []; h.graduations = []
    const line = (await feed({ pages: true })).recommendations.find((r) => r.id === 'bid:it-on-t')!, say = (byHand: boolean) => inside(() => applyRecommendation({ kind: 'bid', payload: line.apply!.payload as Record<string, unknown>, userId: 'user:u1', ...(byHand ? { byHand } : {}) }))
    expect([line.change, line.byHand]).toEqual([{ nowCents: 129, nextCents: 70 }, true])
    expect((await say(false)).result).toMatchObject({ applied: 0, stayed: [{ targetId: 'it-on-t', why: expect.stringContaining('90¢ exceeds the 70¢') }] }); expect(await bid()).toBe(129)
    expect((await say(true)).result).toMatchObject({ applied: 1 }); expect(await bid()).toBe(70)
    await inside(async () => { await db().adBidPolicy.deleteMany({}); await db().campaign.update({ where: { id: 'it-on' }, data: { dynamicBidding: { targetAcos: 0.25 } } }) }); await set(50)
  })
  it('"everything is stopped" holds that yes, as before', async () => {
    await inside(() => db().adsAutomationState.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', halted: true, haltReason: 'test' }, update: { halted: true, haltReason: 'test' } }))
    const r = await inside(() => applyRecommendation({ kind: 'bid', payload: { changes: [{ targetId: 'it-on-t', proposedBidCents: 45 }] }, userId: 'user:u1', byHand: true }))
    expect(r.result).toMatchObject({ applied: 0, stayed: [{ targetId: 'it-on-t', why: expect.stringContaining('stopped') }] }); expect(await bid()).toBe(50)
    await inside(() => db().adsAutomationState.update({ where: { id: 'singleton' }, data: { halted: false, haltReason: null } }))
  })
})

describe('the money of a line', () => {
  it('is in the currency of its market, in the words and beside them; two currencies are never added', async () => {
    h.bids = [proposal('it-on-t', 'campaign', 0.25), { ...proposal('uk-on-t', 'campaign', 0.25), reason: 'Goal 40¢ (€1.20 sales a click)' }]
    h.negatives = [term('waste uk', 'uk-on', 'UK')]
    h.graduations = [term('winner uk', 'uk-on', 'UK', 4)]
    const f = await feed(), of = (id: string) => f.recommendations.find((r) => r.id === id)!
    expect(of('bid:it-on-t')).toMatchObject({ currency: 'EUR', detail: 'ACOS above target. €0.50 → €0.40.', change: { nowCents: 50, nextCents: 40 } })
    expect(of('bid:uk-on-t')).toMatchObject({ currency: 'GBP', detail: 'Goal 40¢ (£1.20 sales a click). £0.50 → £0.40.' })
    expect(of('neg:EXT-uk-on-g:waste uk').detail).toContain('£9.00 spent')
    expect(of('grad:EXT-uk-on-g:winner uk').detail).toContain('£80.00 sales')
    expect(f.recommendations.filter((r) => r.category !== 'sov').some((r) => r.currency === 'GBP' && r.detail.includes('€'))).toBe(false)
    expect(stakeWords([{ estImpactCents: 1_200, currency: 'EUR' }, { estImpactCents: 900, currency: 'GBP' }, { estImpactCents: 300, currency: 'EUR' }])).toBe('€15 + £9')
  })
  it('without the right to see ad spend: the same lines, no amount in a number, in the words or in the yes', async () => {
    const f = await feed(), n = recommendationsWithoutMoney(f)
    expect(n.recommendations.map((r) => r.id)).toEqual(f.recommendations.map((r) => r.id))
    expect(n.recommendations.every((r) => !r.change && !r.detail && !r.apply && !r.estImpactCents && r.metrics?.spendCents === undefined && r.metrics?.acos === undefined)).toBe(true); expect(JSON.stringify(n)).not.toMatch(/€|£/)
    // The spend a person typed into the strategy: the other thresholds stay, that one goes.
    const own = { group: 'negate' as const, source: { level: 'MARKET', label: 'IT', version: 1 }, thresholds: { minClicks: 12, minSpendCents: 7_777, maxOrders: 0, windowDays: 60 }, candidates: 1 }
    const said = recommendationsWithoutMoney({ ...f, searchTerms: { protectedAsins: 0, criteria: { from: 'strategy', defaults: { windowDays: 60, minSpendCents: 1_500, minOrders: 2 }, strategy: [own] } } })
    expect(said.searchTerms!.criteria.strategy).toEqual([{ ...own, thresholds: { minClicks: 12, maxOrders: 0, windowDays: 60 } }])
  })
})

describe('C5 — scope all: every line, read only, each left-out one says why', () => {
  it('lists today\'s full list; the running scope\'s left-outs carry outOfScope', async () => {
    const f = await feed({ scope: 'all' })
    expect(f.scope).toBe('all')
    expect(f.leftOut).toBeUndefined()
    const byId = new Map(f.recommendations.map((r) => [r.id, r]))
    expect([...byId.keys()].filter((id) => id.startsWith('bid:')).sort()).toEqual(['bid:de-on-t', 'bid:it-brain-t', 'bid:it-on-t'])
    expect(byId.get('bid:it-on-t')?.outOfScope).toBeUndefined()
    expect(byId.get('bid:de-on-t')?.outOfScope).toMatch(/^no target ACoS you set: it aimed at 30 % \(the 30 % fallback\)/)
    expect(byId.get('bid:it-brain-t')?.outOfScope).toMatch(/^the bid brain runs the keyword bids of campaign it-brain/)
    expect(byId.get('neg:EXT-it-off-g:waste paused')?.outOfScope).toMatch(/^its campaign is paused: only running campaigns get suggestions/)
    expect(byId.get('grad:EXT-it-off-g:winner paused')?.outOfScope).toMatch(/^its campaign is paused/)
    expect(byId.get('neg:EXT-it-brain-g:waste brain')?.outOfScope).toMatch(/^a product's brain runs the negative.* of campaign "it-brain" \(it-brain\) — product prod-jacket in IT: its own views carry it$/)
    expect(f.recommendations).toHaveLength((await feed()).recommendations.length + 5 + 1) // the 5 left out, and the paused campaign's share-of-voice line
  })
})

describe('C5 — mute-ad-recommendations with markets (Nexus only, he approves it)', () => {
  const tool = () => getTool('mute-ad-recommendations')!
  const ctx = (approvedPreview?: unknown) => ({ approvalId: 'appr-c5', userId: 'owner-1', via: 'claude', approvedPreview }) as never

  it('mute: a preview naming the market, then the run mutes it; undo asks for the unmute', async () => {
    const args = tool().input.parse({ markets: ['de'], op: 'mute', why: 'DE is dormant for now' }) as Record<string, unknown>
    expect(args.markets).toEqual(['DE'])
    const dry = await inside(() => tool().handler(args, ctx()))
    expect(dry.ok).toBe(true)
    const preview = (dry as { preview: { items: Array<{ id: string; from: string; to: string }>; summary: string } }).preview
    expect(preview.items).toEqual([expect.objectContaining({ id: 'market:DE', from: 'shown', to: 'muted' })])
    expect(preview.summary).toMatch(/^Mutes every engine suggestion in DE: Nexus stops offering them/)
    const ran = await inside(() => tool().execute!(args, ctx(preview)))
    expect(ran.ok, (ran as { error?: string }).error).toBe(true)
    expect((await feed()).mutedMarkets).toEqual(['DE'])
    const undo = tool().undo!.request({ after: (ran as { change: { after: unknown } }).change.after } as never)
    expect(undo).toMatchObject({ tool: 'mute-ad-recommendations', args: { markets: ['DE'], op: 'unmute' } })
    expect((undo as { args: Record<string, unknown> }).args).not.toHaveProperty('recommendationIds')
    expect(await inside(() => tool().undo!.current({ after: (ran as { change: { after: unknown } }).change.after } as never))).toEqual({ op: 'mute', items: [{ id: 'market:DE', state: 'muted' }] })
  })

  it('a market mute always waits for a person: never inside the run-by-rule limit, however high', () => {
    const market = { action: 'mute-ad-recommendations', op: 'mute', items: [{ id: 'market:DE', category: 'market' }] }
    const ones = { action: 'mute-ad-recommendations', op: 'mute', items: [{ id: 'bid:t1', category: 'bid' }] }
    expect(tool().withinLimits!(market, { maxItems: 100 })).toMatch(/a person always decides that, it never runs by rule/)
    expect(tool().withinLimits!({ ...market, items: [...market.items, ...ones.items] }, { maxItems: 100 })).toMatch(/never runs by rule/)
    expect(tool().withinLimits!(ones, { maxItems: 100 })).toBeNull() // a mute by id, inside the limit, may still run by rule
  })

  it('refused before anything waits: a market muted already, one with no campaign, nothing named, a dismiss', async () => {
    const refusal = async (a: Record<string, unknown>) => ((await inside(() => tool().handler(tool().input.parse(a) as Record<string, unknown>, ctx()))) as { error?: string }).error
    expect(await refusal({ markets: ['DE'], op: 'mute', why: 'again please' })).toMatch(/DE: its suggestions are muted already/)
    expect(await refusal({ markets: ['ES'], op: 'mute', why: 'not there' })).toMatch(/ES: this business runs no Amazon ad campaign in this market/)
    expect(await refusal({ op: 'mute', why: 'nothing named' })).toMatch(/Name the recommendationIds or the markets/)
    expect(await refusal({ markets: ['DE'], op: 'dismiss', why: 'wrong op' })).toMatch(/markets are muted \(op mute\) and unmuted \(op unmute\)/)
    expect(await refusal({ markets: ['IT'], op: 'unmute', why: 'not muted' })).toMatch(/IT: its suggestions are not muted/)
    await inside(() => unmuteMarkets(['DE']))
  })
})
