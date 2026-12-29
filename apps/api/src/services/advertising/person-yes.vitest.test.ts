/**
 * One rule everywhere a person acts: their yes to a rule's question, a budget moved between campaigns, a bulk and the percents
 * of places wait 20 seconds and can be stopped, all of it together. A yes that makes something new at Amazon waits as a whole.
 * What a rule or an engine does by itself waits as before, and who does not ask gets what they got. The real routes, services,
 * queue rows and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts). Only the clock is moved.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, atAmazon, closeWorld, db, dbMock, denied, gateMock, inside, nexus, OPEN, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P', region: 'EU' }) }))
const dial = vi.hoisted(() => ({ halted: false }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), isAutomationHalted: async () => dial.halted }))

const { applySuggestion } = await import('./ads-suggestion-decide.service.js')
const { inPersonsWindow } = await import('./person-window.js')
const { updateAdTargetWithSync } = await import('./ads-mutation.service.js')
const { updatePlacementBidding } = await import('./ads-create.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
await import('./automation-action-handlers.js')
const { ACTION_HANDLERS } = (await import('../automation-rule.service.js')) as unknown as { ACTION_HANDLERS: Record<string, (...a: unknown[]) => Promise<{ type: string; ok: boolean; output?: unknown; error?: string }>> }

const RULE = 'c0123456789abcdefghijklmn', WINDOW = { stopWindow: 'person' } as const
const FULL = { g: 40, t1: 35, t2: 60 }
const start = Date.now()
const at = (seconds: number) => vi.setSystemTime(start + seconds * 1000)
const isoAt = (seconds: number) => new Date(start + seconds * 1000).toISOString()
const drain = () => inside(() => drainAdsSyncOnce(200))
let app: FastifyInstance
const send = async (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/advertising${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as Record<string, any> } }
const stopAll = (ids: string[]) => send('POST', '/mutations/stop', { ids })
const question = async (id: string, action: object, more: object = {}) => { await inside(() => db().adsRuleSuggestion.create({ data: { id, ruleId: RULE, ruleName: 'Test rule', marketplace: 'IT', entityType: 'AD_TARGET', entityId: 't1', proposedAction: action, proposedKey: id, ...more } as never })) }
const asked = (id: string) => inside(() => db().adsRuleSuggestion.findUniqueOrThrow({ where: { id } }))
const budget = async (id: string) => Number((await inside(() => db().campaign.findUniqueOrThrow({ where: { id } }))).dailyBudget)
const lanes = async () => ((await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } }))).dynamicBidding as { placementBidding?: unknown } | null)?.placementBidding ?? []
const queueRow = (id: string) => inside(() => db().outboundSyncQueue.findUniqueOrThrow({ where: { id } }))
const TOP = 'PLACEMENT_TOP', PAGE = 'PLACEMENT_PRODUCT_PAGE', REST = 'PLACEMENT_REST_OF_SEARCH'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
beforeAll(async () => {
  await openWorld()
  const { default: routes } = await import('../../routes/advertising.routes.js')
  app = Fastify()
  // Signed in with every right, as the live site's own hook says it (lib/auth/rbac-hook.ts).
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'u-1' }, __rbacResolved: { isOwner: true, permissions: new Set() } }); done() })
  app.addHook('preHandler', (_request, _reply, done) => { void inside(async () => done()) })
  await app.register(routes, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await closeWorld() })
beforeEach(async () => {
  await resetWorld(); dial.halted = false; world.gate = () => OPEN
  await inside(async () => {
    await db().adsRuleSuggestion.deleteMany({})
    await db().automationRule.create({ data: { id: RULE, name: 'Test rule', domain: 'advertising', trigger: 'SCHEDULE', enabled: true, dryRun: false, autonomyLevel: 'PROPOSE', conditions: [], actions: [] } as never })
    await db().campaign.create({ data: { id: 'c2', name: 'Second campaign', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: 'X-c2', dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } as never })
  })
  vi.useFakeTimers({ toFake: ['Date'] }); at(0)
})
afterEach(() => { vi.useRealTimers() })

describe('the yes to a question', () => {
  const RAISE = { type: 'bid_apply', op: 'set', value: 0.5, adTargetId: 't1' }

  it('a bid: written in the rule\'s name, waits 20 seconds, is sent once', async () => {
    await question('q1', RAISE)
    const { status, body } = await send('POST', '/suggestions/q1/apply', WINDOW)
    expect([status, body.ok, body.stopUntil]).toEqual([200, true, isoAt(20)]); expect(body.queued).toEqual([{ outboundQueueId: expect.any(String), stopUntil: isoAt(20) }])
    expect((await queueRow(body.queued[0].outboundQueueId)).payload).toMatchObject({ actor: `automation:${RULE}` })
    at(19); await drain(); expect(atAmazon()).toEqual(FULL)
    at(21); await drain(); await drain()
    expect(world.sent).toEqual([{ id: 'X-t1', cents: 50 }]); expect((await asked('q1')).status).toBe('applied')
  })

  it('stopped: nothing is sent, the old bid stands, and the question waits again; a second yes works', async () => {
    await question('q1', RAISE)
    const { body } = await send('POST', '/suggestions/q1/apply', WINDOW)
    expect(await stopAll(body.queued.map((q: { outboundQueueId: string }) => q.outboundQueueId))).toMatchObject({ status: 200, body: { ok: true } })
    expect((await nexus()).t1).toEqual([35, null]); expect(await asked('q1')).toMatchObject({ status: 'pending', decidedAt: null })
    at(400); await drain(); expect(world.sent).toEqual([])
    expect((await send('POST', '/suggestions/q1/apply', WINDOW)).body.ok).toBe(true)
  })

  it('who does not ask gets what they got: 5 minutes, and an answer without the new words', async () => {
    await question('q1', RAISE)
    const { body } = await send('POST', '/suggestions/q1/apply')
    expect(body.ok).toBe(true); expect(body).not.toHaveProperty('stopUntil'); expect(body).not.toHaveProperty('queued')
    expect((await inside(() => db().outboundSyncQueue.findFirstOrThrow({}))).holdUntil?.toISOString()).toBe(isoAt(300))
  })

  it('a yes that is not a person\'s (a team rule, Claude) waits as before', async () => {
    await question('q1', RAISE)
    const out = await inside(() => applySuggestion('q1', {}, 'automation:team-rule', { operatorApproved: false, approval: { changeSetId: 'set', reason: 'by rule' } }))
    expect(out).toMatchObject({ ok: true }); expect(out.stopUntil).toBeUndefined()
    expect((await inside(() => db().outboundSyncQueue.findFirstOrThrow({}))).holdUntil?.toISOString()).toBe(isoAt(300))
  })

  it('their own number in the yes is the bid, or the budget, that is written; also a bid held to the market\'s highest', async () => {
    await question('q1', { ...RAISE, op: 'incPct', value: 20 })
    expect((await send('POST', '/suggestions/q1/apply', { ...WINDOW, resultBidCents: 41 })).body).toMatchObject({ ok: true, stopUntil: isoAt(20) }); expect((await nexus()).t1).toEqual([41, null])
    await question('q2', { type: 'budget_apply', op: 'incPct', value: 20, campaignId: 'c' }, { entityType: 'CAMPAIGN', entityId: 'c' })
    await send('POST', '/suggestions/bulk', { ...WINDOW, ops: [{ id: 'q2', kind: 'apply', resultBudgetEur: 23 }] }); expect(await budget('c')).toBe(23)
    await question('q3', { ...RAISE, adTargetId: 't2', op: 'setValue', value: 0.44, enforcedMaxBid: { toCents: 44 } }, { entityId: 't2' })
    await send('POST', '/suggestions/q3/apply'); expect((await nexus()).t2).toEqual([44, null])
  })

  it('their own budget under the lowest Amazon takes in this market is said, and nothing is saved', async () => {
    await question('q2', { type: 'budget_apply', op: 'incPct', value: 20, campaignId: 'c' }, { entityType: 'CAMPAIGN', entityId: 'c' }); const before = await budget('c')
    const { body } = await send('POST', '/suggestions/q2/apply', { ...WINDOW, resultBudgetEur: 0.2 })
    expect(body).toMatchObject({ ok: false, error: expect.stringMatching(/daily budget.*0\.20.*1\.00/) }); expect(await budget('c')).toBe(before)
    expect((await asked('q2')).status).not.toBe('applied'); expect(await inside(() => db().outboundSyncQueue.count())).toBe(0)
    expect((await send('PATCH', '/campaigns/c', { ...WINDOW, dailyBudget: 0.2 })).body).toMatchObject({ ok: false, error: expect.stringMatching(/daily budget/) })
    expect((await send('POST', '/suggestions/q2/apply', { ...WINDOW, resultBudgetEur: 1 })).body).toMatchObject({ ok: true }); expect(await budget('c')).toBe(1)
  })

  it('a yes they stopped is no automatic move of the bid; one that goes is', async () => {
    const { recentAutoMoves } = await import('./ads-bid-optimizer.service.js')
    const moves = async () => (await inside(() => recentAutoMoves(['t1'], new Date()))).get('t1')?.map((m) => m.toCents) ?? []
    await question('q1', RAISE); const { body } = await send('POST', '/suggestions/q1/apply', WINDOW)
    expect(await moves()).toEqual([50]); at(5); await stopAll(body.queued.map((q: any) => q.outboundQueueId)); expect(await moves()).toEqual([])
    at(10); await send('POST', '/suggestions/q1/apply', WINDOW); at(40); await drain(); expect(await moves()).toEqual([50])
  })

  it('a bulk yes: each line has its own time and its own stop', async () => {
    await question('q1', RAISE); await question('q2', { ...RAISE, adTargetId: 't2', value: 0.7 }, { entityId: 't2' }); await question('q3', RAISE)
    const { body } = await send('POST', '/suggestions/bulk', { ...WINDOW, ops: [{ id: 'q1', kind: 'apply' }, { id: 'q2', kind: 'apply' }, { id: 'q3', kind: 'dismiss' }] })
    expect(body.results.map((r: any) => [r.id, r.ok, r.stopUntil])).toEqual([['q1', true, isoAt(20)], ['q2', true, isoAt(20)], ['q3', true, undefined]])
    await stopAll([body.results[1].queued[0].outboundQueueId])
    at(21); await drain()
    expect(world.sent).toEqual([{ id: 'X-t1', cents: 50 }])
    expect([(await asked('q1')).status, (await asked('q2')).status, (await asked('q3')).status]).toEqual(['applied', 'pending', 'dismissed'])
  })

  it('a yes with several bids: all are stopped together, or none when one has left', async () => {
    await question('q1', { type: 'raise_bids_for_rank_defense', percent: 20, campaignId: 'c' }, { entityType: 'CAMPAIGN', entityId: 'c' })
    const { body } = await send('POST', '/suggestions/q1/apply', WINDOW)
    const ids = body.queued.map((q: any) => q.outboundQueueId); expect(ids).toHaveLength(2)
    await inside(() => db().outboundSyncQueue.update({ where: { id: ids[0] }, data: { holdUntil: new Date(start - 1000) } })); await drain()
    expect(await stopAll(ids)).toMatchObject({ status: 409, body: { ok: false, error: 'one_has_left', stopped: [], tooLate: [{ outboundQueueId: ids[0], alreadySent: true }] } })
    expect([(await nexus()).t1, (await nexus()).t2]).toEqual([[42, null], [72, null]]); expect((await asked('q1')).status).toBe('applied')
    at(21); await drain(); expect(world.sent).toHaveLength(2)
  })

  it('"pause" from Suggestions is a stop: at once', async () => {
    await question('q1', RAISE)
    expect((await send('POST', '/suggestions/q1/pause-target', WINDOW)).body).toMatchObject({ ok: true, stopUntil: null })
    expect(world.jobs.at(-1)!.delay).toBeLessThan(1_500)
  })

  it('the Tracker and the plans of the AI: what goes at once today waits, and stopped, the proposal waits again', async () => {
    await inside(async () => {
      await db().keywordBidProposal.deleteMany({}); await db().autopilotPlan.deleteMany({})
      await db().keywordBidProposal.create({ data: { id: 'p1', marketplace: 'IT', term: 'kw t1', requestedBidCents: 50, matchedTargets: 1, matchedCampaigns: 1, actionableTargets: 1, actionableCampaigns: 1, excludedByReason: {}, targetIds: ['t1'], commitmentCents: 0, ceilingVerdict: 'OK', ceilingMessage: '', confirmationText: '', status: 'APPLIED', decidedAt: new Date() } as never })
      await db().autopilotPlan.create({ data: { id: 'plan', name: 'Test plan', marketplace: 'IT', decisions: { create: { id: 'd1', cycle: 'fast', module: 'bid', action: 'BID_RAISE', reason: 'test', status: 'APPLIED' } } } as never })
    })
    for (const [about, state] of [[{ proposalId: 'p1' }, () => db().keywordBidProposal.findUniqueOrThrow({ where: { id: 'p1' } })], [{ decisionId: 'd1' }, () => db().autopilotDecision.findUniqueOrThrow({ where: { id: 'd1' } })]] as const) {
      const { queued } = await inside(() => inPersonsWindow(WINDOW, () => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 50 }, actor: 'user:tracker', applyImmediately: true, asNormalBid: true }), about))
      expect(queued).toEqual([{ outboundQueueId: expect.any(String), stopUntil: isoAt(20) }])
      expect((await send('DELETE', `/mutations/${queued[0]!.outboundQueueId}`)).body.ok).toBe(true)
      expect((await inside<{ status: string }>(state)).status).toBe('PROPOSED'); expect((await nexus()).t1).toEqual([35, null])
    }
  })
})

describe('the yes that makes something new at Amazon waits as a whole', () => {
  const real = ACTION_HANDLERS.promote_to_exact!
  let calls: boolean[] = [], answer: { ok: boolean; output?: unknown; error?: string } = { ok: true }
  beforeEach(() => { calls = []; answer = { ok: true, output: { confirmed: 1 } }; ACTION_HANDLERS.promote_to_exact = async (_a, _c, meta) => { calls.push((meta as { dryRun: boolean }).dryRun); return { type: 'promote_to_exact', ...answer } } })
  afterEach(() => { ACTION_HANDLERS.promote_to_exact = real })
  const harvest = () => question('q1', { type: 'promote_to_exact', query: 'new words' }, { entityType: 'SEARCH_TERM', entityId: 'X-c:new words' })

  it('nothing is made for 20 seconds, then once; the question says so', async () => {
    await harvest()
    const { body } = await send('POST', '/suggestions/q1/apply', WINDOW)
    expect(body).toMatchObject({ ok: true, stopUntil: isoAt(20), queued: [{ stopUntil: isoAt(20) }] }); expect(calls).toEqual([true])
    expect((await asked('q1')).status).toBe('applied'); expect((await send('POST', '/suggestions/q1/apply', WINDOW)).status).toBe(409)
    at(19); await drain(); expect(calls).toEqual([true])
    at(21); await Promise.all([drain(), drain()]); await drain()
    expect(calls).toEqual([true, false]); expect(await asked('q1')).toMatchObject({ status: 'applied', appliedResult: { output: { confirmed: 1 } } })
    expect((await queueRow(body.queued[0].outboundQueueId)).syncStatus).toBe('SUCCESS')
  })

  it('stopped: it is never made, and the question waits again', async () => {
    await harvest()
    const { body } = await send('POST', '/suggestions/q1/apply', WINDOW)
    expect(await send('DELETE', `/mutations/${body.queued[0].outboundQueueId}`)).toMatchObject({ status: 200, body: { ok: true } })
    at(400); await drain(); expect(calls).toEqual([true]); expect((await asked('q1')).status).toBe('pending')
  })

  it('what the rule refuses is said at once; what is refused when its time comes brings the question back with the reason', async () => {
    await harvest(); answer = { ok: false, error: 'No destination for it' }
    expect((await send('POST', '/suggestions/q1/apply', WINDOW)).body).toMatchObject({ ok: false, error: 'No destination for it' }); expect((await asked('q1')).status).toBe('pending')
    answer = { ok: true, output: {} }
    const { body } = await send('POST', '/suggestions/q1/apply', WINDOW)
    at(21); dial.halted = true; await drain()
    expect(calls).toEqual([true, true]); expect(await asked('q1')).toMatchObject({ status: 'pending', appliedResult: { error: 'automation_halted' } })
    expect((await queueRow(body.queued[0].outboundQueueId)).syncStatus).toBe('SKIPPED')
  })

  it('without the window it is made at once, as before', async () => {
    await harvest(); await send('POST', '/suggestions/q1/apply'); expect(calls).toEqual([false])
  })
})

describe('a budget moved between campaigns, and a bulk by product', () => {
  const move = (more: object = WINDOW) => send('POST', '/budget-transfer', { fromId: 'c', toId: 'c2', cents: 500, ...more })

  it('both halves are stopped together', async () => {
    const { body } = await move()
    expect(body).toMatchObject({ ok: true, stopUntil: isoAt(20) }); expect(body.queued).toHaveLength(2)
    expect([await budget('c'), await budget('c2')]).toEqual([15, 25])
    expect((await stopAll(body.queued.map((q: any) => q.outboundQueueId))).body.ok).toBe(true)
    expect([await budget('c'), await budget('c2')]).toEqual([20, 20])
    at(400); expect((await drain()).processed).toBe(0)
  })

  it('one half has left: none is stopped', async () => {
    const { body } = await move()
    await inside(() => db().outboundSyncQueue.update({ where: { id: body.queued[0].outboundQueueId }, data: { holdUntil: new Date(start - 1000) } })); await drain()
    expect((await stopAll(body.queued.map((q: any) => q.outboundQueueId))).status).toBe(409)
    expect([await budget('c'), await budget('c2')]).toEqual([15, 25])
  })

  for (const [why, spoil] of [
    ['its own highest budget', () => inside(() => db().campaign.update({ where: { id: 'c2' }, data: { maxBudgetCents: 2200 } }))],
    ['a database that saves nothing', async () => { world.noTransaction = { after: 1, times: 3 } }],
  ] as const) it(`the second half is refused by ${why}: the first is stopped, and nothing is sent`, async () => {
    await spoil()
    const { status, body } = await move()
    expect([status, body.stage, body.compensated]).toEqual([422, 'raise', true]); expect([await budget('c'), await budget('c2')]).toEqual([20, 20])
    at(400); await drain(); expect(await inside(() => db().outboundSyncQueue.count({ where: { syncStatus: 'SUCCESS' } }))).toBe(0)
  })

  it('without the window as before: 5 minutes, and no list', async () => {
    const { body } = await move({}); expect(body.from.stopUntil).toBe(isoAt(300)); expect(body).not.toHaveProperty('queued')
  })

  it('a bulk by product: each campaign has its own line', async () => {
    await inside(async () => {
      const p = await db().product.upsert({ where: { workspaceId_sku: { workspaceId: 'x', sku: 'TEST-YES' } } as never, create: { sku: 'TEST-YES', name: 'Test product', basePrice: '10.00' } as never, update: {} }).catch(async () => (await db().product.findFirst({ where: { sku: 'TEST-YES' } })) ?? db().product.create({ data: { sku: 'TEST-YES', name: 'Test product', basePrice: '10.00' } as never }))
      await db().adProductAd.create({ data: { id: 'pa', adGroupId: 'g', productId: p!.id, sku: 'TEST-YES', externalAdId: 'X-pa' } as never })
      const { body } = await send('POST', '/by-product/bulk', { productIds: [p!.id], action: 'budgetPct', value: 10, ...WINDOW })
      expect(body).toMatchObject({ ok: true, succeeded: 1, queued: [{ campaignId: 'c', outboundQueueId: expect.any(String), stopUntil: isoAt(20) }] })
    })
  })
})

describe('the percents of places', () => {
  const set = (adjustments: object[], more: object = WINDOW) => send('PATCH', '/campaigns/c/placements', { adjustments, partial: true, ...more })
  beforeEach(async () => { world.lanes.set('X-c', [{ placement: TOP, percentage: 50 }, { placement: REST, percentage: 10 }]); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { placementBidding: world.lanes.get('X-c'), targetAcos: 0.3 } } as never })) })

  it('wait 20 seconds; what Amazon has for the other places at that moment stays', async () => {
    const { body } = await set([{ placement: TOP, percentage: 80 }])
    expect(body).toMatchObject({ ok: true, mode: 'waiting', stopUntil: isoAt(20), outboundQueueId: expect.any(String) })
    expect(await lanes()).toEqual([{ placement: TOP, percentage: 50 }, { placement: REST, percentage: 10 }]); expect(world.sentLanes).toEqual([])
    world.lanes.set('X-c', [{ placement: TOP, percentage: 50 }, { placement: REST, percentage: 10 }, { placement: PAGE, percentage: 25 }]) // somebody sets another place at Amazon
    at(21); await Promise.all([drain(), drain()])
    expect(world.sentLanes).toHaveLength(1)
    const now = Object.fromEntries((world.lanes.get('X-c') ?? []).map((l) => [l.placement, l.percentage])); expect(now).toEqual({ [TOP]: 80, [REST]: 10, [PAGE]: 25 })
    expect(Object.fromEntries((await lanes() as Array<{ placement: string; percentage: number }>).map((l) => [l.placement, l.percentage]))).toEqual(now)
    expect((await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } }))).dynamicBidding).toMatchObject({ targetAcos: 0.3 })
  })

  it('stopped: Amazon hears nothing, and Nexus never had other percents', async () => {
    const { body } = await set([{ placement: TOP, percentage: 80 }])
    expect((await send('DELETE', `/mutations/${body.outboundQueueId}`)).body).toMatchObject({ ok: true, restored: [TOP], kept: [] })
    at(400); await drain(); expect(world.sentLanes).toEqual([]); expect(await lanes()).toEqual([{ placement: TOP, percentage: 50 }, { placement: REST, percentage: 10 }])
  })

  it('a second change of the same place replaces the first; another place goes too', async () => {
    await set([{ placement: TOP, percentage: 80 }]); at(5); await set([{ placement: TOP, percentage: 90 }]); await set([{ placement: PAGE, percentage: 30 }])
    at(26); await drain()
    expect(world.sentLanes).toHaveLength(2)
    expect(Object.fromEntries(world.lanes.get('X-c')!.map((l) => [l.placement, l.percentage]))).toEqual({ [TOP]: 90, [REST]: 10, [PAGE]: 30 })
  })

  it('the hourly plan sets the place meanwhile: the person\'s wish is sent all the same, and the plan goes on after it', async () => {
    const { body } = await set([{ placement: TOP, percentage: 80 }, { placement: PAGE, percentage: 30 }]); at(5)
    const plan = (percentage: number) => inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: [{ placement: TOP, percentage }, { placement: REST, percentage: 10 }], actor: 'automation:rank-defend-plan1' }))
    expect(await plan(120)).toMatchObject({ ok: false, mode: 'blocked', reason: expect.stringContaining('a person\'s change is on its way') })
    at(21); await drain()
    expect(Object.fromEntries(world.lanes.get('X-c')!.map((l) => [l.placement, l.percentage]))).toEqual({ [TOP]: 80, [REST]: 10, [PAGE]: 30 })
    expect(await queueRow(body.outboundQueueId)).toMatchObject({ syncStatus: 'SUCCESS' })
    expect((await plan(120)).ok).toBe(true); expect(Object.fromEntries(world.lanes.get('X-c')!.map((l) => [l.placement, l.percentage]))[TOP]).toBe(120)
  })

  it('refused: said at once; refused only when its time comes: nothing changes', async () => {
    world.gate = () => denied('authority_pin')
    expect((await set([{ placement: TOP, percentage: 80 }])).body).toMatchObject({ ok: false, mode: 'blocked', deniedAt: 'authority_pin' })
    world.gate = () => OPEN; const { body } = await set([{ placement: TOP, percentage: 80 }])
    world.gate = () => denied('authority_pin'); at(21); await drain()
    expect(await queueRow(body.outboundQueueId)).toMatchObject({ syncStatus: 'SKIPPED', errorMessage: expect.stringContaining('authority_pin') }); expect(world.sentLanes).toEqual([])
  })

  it('without the window, by a rule and by the hourly plan: at once, as before', async () => {
    expect((await set([{ placement: TOP, percentage: 80 }], {})).body).toMatchObject({ ok: true, mode: 'live' }); expect(world.sentLanes).toHaveLength(1)
    await inside(() => updatePlacementBidding({ campaignId: 'c', adjustments: [{ placement: TOP, percentage: 90 }], partial: true, actor: `automation:${RULE}`, ...WINDOW }))
    expect(world.sentLanes).toHaveLength(2); expect(await inside(() => db().outboundSyncQueue.count())).toBe(0)
  })

  it('the yes to a place question waits the same', async () => {
    await question('q1', { type: 'placement_apply', op: 'set', value: 70, placement: TOP, campaignId: 'c' }, { entityType: 'CAMPAIGN', entityId: 'c' })
    const { body } = await send('POST', '/suggestions/q1/apply', WINDOW)
    expect(body).toMatchObject({ ok: true, stopUntil: isoAt(20) }); expect(world.sentLanes).toEqual([])
    at(21); await drain(); expect(world.sentLanes).toEqual([{ id: 'X-c', lanes: expect.arrayContaining([{ placement: TOP, percentage: 70 }]) }]); expect((await asked('q1')).status).toBe('applied')
  })
})
