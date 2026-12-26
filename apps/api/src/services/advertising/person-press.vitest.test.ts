/**
 * One press of a person is one thing: all its lines leave together, 20 seconds after the last one was queued, and one stop takes
 * them all back as if they had never been. While it waits nothing automatic replaces it, and what was built on it is not pulled
 * away. The real routes, services, queue rows and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts). Only the
 * clock is moved. Every name is made up.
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
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), isAutomationHalted: async () => false }))

const { updateAdTargetWithSync, updateCampaignWithSync } = await import('./ads-mutation.service.js')
const { updatePlacementBidding } = await import('./ads-create.service.js')
const { personBidTargetIds } = await import('./bid-grid.service.js')
const { suppressCampaignBids } = await import('./ads-bid-suppression.service.js')
const { drainAdsSyncOnce, reclaimCrashedAdWrites } = await import('../../workers/ads-sync.worker.js')
await import('./automation-action-handlers.js')
const { ACTION_HANDLERS } = (await import('../automation-rule.service.js')) as unknown as { ACTION_HANDLERS: Record<string, (...a: unknown[]) => Promise<{ type: string; ok: boolean; output?: unknown; error?: string }>> }

type Json = Record<string, any>
const RULE = 'c0123456789abcdefghijklmn', WINDOW = { stopWindow: 'person' } as const
const start = Date.now()
const at = (seconds: number) => vi.setSystemTime(start + seconds * 1000)
const isoAt = (seconds: number) => new Date(start + seconds * 1000).toISOString()
const drain = () => inside(() => drainAdsSyncOnce(500))
let app: FastifyInstance
/** Who is signed in; null: with every right, as the live site's own hook says it (lib/auth/rbac-hook.ts). */
const who = { id: 'u-1', permissions: null as string[] | null }
const send = async (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/advertising${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as Json } }
const stop = (what: { pressId: string } | { ids: string[] }) => send('POST', '/mutations/stop', what)
const idsOf = (body: Json): string[] => body.queued.map((q: Json) => q.outboundQueueId)
const question = (id: string, action: object, more: object = {}) => inside(() => db().adsRuleSuggestion.create({ data: { id, ruleId: RULE, ruleName: 'Test rule', marketplace: 'IT', entityType: 'AD_TARGET', entityId: 't1', proposedAction: action, proposedKey: id, status: 'pending', ...more } as never }))
const asked = (id: string) => inside(() => db().adsRuleSuggestion.findUniqueOrThrow({ where: { id } }))
const budget = async (id: string) => Number((await inside(() => db().campaign.findUniqueOrThrow({ where: { id } }))).dailyBudget)
const queueRow = (id: string) => inside(() => db().outboundSyncQueue.findUniqueOrThrow({ where: { id } }))
const rule = (adTargetId: string, bidCents: number) => inside(() => updateAdTargetWithSync({ adTargetId, patch: { bidCents }, actor: `automation:${RULE}` }))
const TOP = 'PLACEMENT_TOP', PAGE = 'PLACEMENT_PRODUCT_PAGE', REST = 'PLACEMENT_REST_OF_SEARCH'
const L = (lanes: unknown) => Object.fromEntries(((lanes ?? []) as Array<{ placement: string; percentage: number }>).map((l) => [l.placement, l.percentage]))
const campaign = (id: string) => inside(() => db().campaign.create({ data: { id, name: `Campaign ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: `X-${id}`, dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } as never }))

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
beforeAll(async () => {
  await openWorld()
  const { default: routes } = await import('../../routes/advertising.routes.js')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: who.id } }, { __rbacResolved: { isOwner: !who.permissions, permissions: new Set(who.permissions ?? []) } }); done() })
  app.addHook('preHandler', (_request, _reply, done) => { void inside(async () => done()) })
  await app.register(routes, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await closeWorld() })
beforeEach(async () => {
  await resetWorld(); world.gate = () => OPEN; who.id = 'u-1'; who.permissions = null
  await inside(async () => {
    await db().adsRuleSuggestion.deleteMany({}); await db().bidHold.deleteMany({}); await db().bidBrainEnrollment.deleteMany({})
    await db().automationRule.create({ data: { id: RULE, name: 'Test rule', domain: 'advertising', trigger: 'SCHEDULE', enabled: true, dryRun: false, autonomyLevel: 'PROPOSE', conditions: [], actions: [] } as never })
  })
  await campaign('c2'); await campaign('c3')
  vi.useFakeTimers({ toFake: ['Date'] }); at(0)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

describe('one press, one time, one id', () => {
  const lines = async (n: number) => {
    await inside(() => db().adTarget.createMany({ data: Array.from({ length: n }, (_, k) => ({ id: `b${k}`, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `word ${k}`, externalTargetId: `X-b${k}`, bidCents: 50 })) as never }))
    return Array.from({ length: n }, (_, k) => ({ adTargetId: `b${k}`, bidCents: 60 }))
  }

  it('every line of a bulk leaves 20 seconds after the last one, however long the bulk took; until then none may leave', async () => {
    const entries = await lines(30)
    // The clock moves on with every bid that is read: 2 seconds a line, a minute for the bulk.
    let now = 0
    const real = world.gate; world.gate = (a) => { at(now += 2); return real(a) }
    const { body } = await send('POST', '/ad-targets/bulk-bid', { ...WINDOW, entries })
    expect(now).toBe(60); world.gate = real
    expect(body.pressId).toEqual(expect.any(String)); expect(body.stopUntil).toBe(isoAt(80))
    expect(new Set(body.outcomes.map((o: Json) => o.stopUntil))).toEqual(new Set([isoAt(80)]))
    const rows = await inside(() => db().outboundSyncQueue.findMany({ select: { holdUntil: true } }))
    expect(new Set(rows.map((r) => r.holdUntil!.toISOString()))).toEqual(new Set([isoAt(80)]))
    expect(world.jobs).toHaveLength(30); expect(new Set(world.jobs.map((j) => j.delay))).toEqual(new Set([20_500]))
    at(79); await drain(); expect(world.sent).toEqual([])
    at(81); await drain(); expect(world.sent).toHaveLength(30)
  })

  it('stopped by its id: every line goes back, and the answer says how many', async () => {
    const { body } = await send('POST', '/ad-targets/bulk-bid', { ...WINDOW, entries: await lines(30) })
    expect(await stop({ pressId: body.pressId })).toMatchObject({ status: 200, body: { ok: true, count: 30 } })
    expect(await inside(() => db().adTarget.count({ where: { id: { startsWith: 'b' }, bidCents: 50 } }))).toBe(30)
    at(400); await drain(); expect(world.sent).toEqual([])
    expect(await stop({ pressId: body.pressId })).toMatchObject({ status: 409, body: { ok: false, count: 0 } })
    expect(await stop({ pressId: 'nobody' })).toMatchObject({ status: 404 })
  })

  it('a line that was stopped alone before does not hold the rest back; after the time nothing is stopped', async () => {
    const { body } = await send('POST', '/ad-targets/bulk-bid', { ...WINDOW, entries: await lines(3) })
    await send('DELETE', `/mutations/${body.outcomes[0].outboundQueueId}`)
    expect(await stop({ pressId: body.pressId })).toMatchObject({ body: { ok: true, count: 2 } })
    const again = (await send('POST', '/ad-targets/bulk-bid', { ...WINDOW, entries: [{ adTargetId: 'b0', bidCents: 70 }, { adTargetId: 'b1', bidCents: 70 }] })).body
    at(21); expect(await stop({ pressId: again.pressId })).toMatchObject({ status: 409, body: { ok: false, error: 'one_has_left', count: 0 } })
  })

  it('one change is a press too; a pause of a press still goes at once; many ids may be named', async () => {
    const one = (await send('PATCH', '/ad-targets/t1', { bidCents: 50, ...WINDOW })).body
    expect(one).toMatchObject({ stopUntil: isoAt(20), pressId: expect.any(String) }); expect(await stop({ pressId: one.pressId })).toMatchObject({ body: { ok: true, count: 1 } })
    const pause = (await send('PATCH', '/ad-targets/t1', { status: 'PAUSED', ...WINDOW })).body
    expect(pause.stopUntil).toBeNull(); expect(world.jobs.at(-1)).toEqual({ queueId: pause.outboundQueueId, delay: 500 })
    expect((await stop({ ids: Array.from({ length: 501 }, (_, i) => `x${i}`) })).status).toBe(404)
  })

  it('who does not ask for the window gets no press', async () => {
    const { body } = await send('PATCH', '/ad-targets/t1', { bidCents: 50 })
    expect(body).not.toHaveProperty('pressId'); expect(body.stopUntil).toBe(isoAt(300))
  })
})

describe('a stop never pulls away what a newer change stands on', () => {
  it.each([['into', 'c', 'c2', 'c3', 'c2'], ['from', 'c', 'c2', 'c', 'c3']])('two transfers %s one campaign: the first cannot be stopped alone, the second can', async (_what, from1, to1, from2, to2) => {
    const a = (await send('POST', '/budget-transfer', { fromId: from1, toId: to1, cents: 500, ...WINDOW })).body; at(2)
    const b = (await send('POST', '/budget-transfer', { fromId: from2, toId: to2, cents: 500, ...WINDOW })).body; at(4)
    const before = [await budget('c'), await budget('c2'), await budget('c3')]
    const no = await stop({ pressId: a.pressId })
    expect(no).toMatchObject({ status: 409, body: { ok: false, error: 'newer_change', message: 'A newer change of this budget stands on it. Stop that one first.', count: 0 } })
    expect([await budget('c'), await budget('c2'), await budget('c3')]).toEqual(before)
    expect((await stop({ pressId: b.pressId })).status).toBe(200); expect((await stop({ pressId: a.pressId })).status).toBe(200)
    expect([await budget('c'), await budget('c2'), await budget('c3')]).toEqual([20, 20, 20])
  })

  it('the same for a bid, a status and a place; both named together are stopped', async () => {
    const one = (await send('PATCH', '/ad-targets/t1', { bidCents: 50, ...WINDOW })).body; at(1)
    const two = (await send('PATCH', '/ad-targets/t1', { bidCents: 70, ...WINDOW })).body
    expect(await send('DELETE', `/mutations/${one.outboundQueueId}`)).toMatchObject({ status: 409, body: { error: 'newer_change', reason: 'A newer change of this bid stands on it. Stop that one first.' } })
    expect((await stop({ ids: [one.outboundQueueId, two.outboundQueueId] })).body).toMatchObject({ ok: true, count: 2 }); expect((await nexus()).t1).toEqual([35, null])
    const p1 = (await send('PATCH', '/campaigns/c/placements', { ...WINDOW, partial: true, adjustments: [{ placement: TOP, percentage: 80 }] })).body; at(2)
    await send('PATCH', '/campaigns/c/placements', { ...WINDOW, partial: true, adjustments: [{ placement: TOP, percentage: 60 }] })
    expect(await stop({ pressId: p1.pressId })).toMatchObject({ status: 409, body: { message: 'A newer change of this place stands on it. Stop that one first.' } })
  })

  it('a newer change that was sent already is said as it is', async () => {
    const one = (await send('PATCH', '/campaigns/c', { dailyBudget: 25, ...WINDOW })).body; at(1)
    await send('PATCH', '/campaigns/c', { dailyBudget: 30, applyImmediately: true }); await drain()
    expect(await stop({ ids: [one.outboundQueueId] })).toMatchObject({ status: 409, body: { error: 'newer_change', message: 'A newer change of this budget stands on it, and it was sent already. Take that one back instead.' } })
  })
})

describe('a stopped change leaves nothing behind', () => {
  it('no bid of a person, no line in the bid history; the change log says it was stopped', async () => {
    const { body } = await send('PATCH', '/ad-targets/t1', { bidCents: 90, ...WINDOW })
    expect([...await inside(() => personBidTargetIds({ targetIds: ['t1'] }))]).toEqual(['t1'])
    await send('DELETE', `/mutations/${body.outboundQueueId}`)
    expect([...await inside(() => personBidTargetIds({ targetIds: ['t1'] }))]).toEqual([]); expect([...await inside(() => personBidTargetIds())]).toEqual([])
    expect(await inside(() => db().campaignBidHistory.count())).toBe(0)
    expect(await inside(() => db().advertisingActionLog.findMany({ select: { amazonResponseStatus: true } }))).toEqual([{ amazonResponseStatus: 'CANCELLED' }])
    // A second change of the same bid, seconds later, that did happen: two lines, and only one of them was stopped.
    await send('PATCH', '/ad-targets/t1', { bidCents: 40, ...WINDOW }); const places = (await send('PATCH', '/campaigns/c/placements', { ...WINDOW, partial: true, adjustments: [{ placement: TOP, percentage: 80 }] })).body
    await stop({ pressId: places.pressId })
    const { listChanges } = await import('./ads-changes.service.js')
    const lines = (await inside(() => listChanges({ from: new Date(Date.now() - 86_400_000), to: new Date(Date.now() + 86_400_000) }))).items.map((i) => [i.field, i.oldValue, i.newValue, i.delivery?.state, i.stopped?.by ?? null])
    expect(lines).toEqual(expect.arrayContaining([['bid', '35', '90', 'CANCELLED', 'user:u-1'], ['bid', '35', '40', 'PENDING', null], [TOP, '0', '80', 'CANCELLED', 'user:u-1']])); expect(lines).toHaveLength(3)
  })

  it('on a campaign of the bid brain: the hold of the stopped bid goes, the older one it ended holds again, the strategy too', async () => {
    vi.stubEnv('NEXUS_BID_BRAIN_MODE', 'live')
    await inside(() => db().bidBrainEnrollment.create({ data: { campaignId: 'c', marketplace: 'IT', mode: 'LIVE', enrolledBy: 'user:u-1' } as never }))
    const until = new Date(start + 9 * 86_400_000)
    await inside(() => db().bidHold.create({ data: { campaignId: 'c', targetId: 't1', kind: 'CLAUDE', until, by: 'user:u-9' } as never }))
    const bid = (await send('PATCH', '/ad-targets/t1', { bidCents: 90, ...WINDOW })).body, strategy = (await send('PATCH', '/campaigns/c', { biddingStrategy: 'MANUAL', ...WINDOW })).body
    expect(await inside(() => db().bidHold.count({ where: { endedAt: null } }))).toBe(2)
    expect((await stop({ ids: [bid.outboundQueueId, strategy.outboundQueueId] })).body.ok).toBe(true)
    expect(await inside(() => db().bidHold.findMany({ select: { targetId: true, kind: true, until: true, by: true, endedAt: true, endedBy: true } }))).toEqual([{ targetId: 't1', kind: 'CLAUDE', until, by: 'user:u-9', endedAt: null, endedBy: null }])
  })

  it('a rule\'s own change that a person stopped does not use up the rule\'s money of the day', async () => {
    await inside(() => db().automationRule.update({ where: { id: RULE }, data: { maxDailyAdSpendCentsEur: 500 } as never }))
    const raise = () => inside(() => ACTION_HANDLERS.budget_apply!({ type: 'budget_apply', op: 'incAbs', value: 4, campaignId: 'c' }, {}, { dryRun: false, ruleId: RULE }))
    const first = await raise(); expect(first.ok).toBe(true)
    await inside(() => db().automationRuleExecution.create({ data: { ruleId: RULE, dryRun: false, status: 'SUCCESS', startedAt: new Date(), triggerData: {}, actionResults: [first] } as never }))
    expect(await raise()).toMatchObject({ ok: false, error: expect.stringContaining('DAILY_AD_SPEND_CAP') })
    await stop({ ids: [(first.output as Json).outboundQueueId] }); expect((await raise()).ok).toBe(true)
  })

  it('the put-back cannot be saved: the change is not stopped, never half', async () => {
    const { body } = await send('PATCH', '/ad-targets/t1', { bidCents: 90, ...WINDOW })
    world.noTransaction = { after: 0, times: 9, atEnd: true }
    const r = await send('DELETE', `/mutations/${body.outboundQueueId}`); world.noTransaction = null
    expect(r.body.ok).toBe(false); expect((await queueRow(body.outboundQueueId)).syncStatus).toBe('PENDING'); expect((await nexus()).t1[0]).toBe(90)
  })
})

describe('places: the newest wish of the person', () => {
  beforeEach(async () => { world.lanes.set('X-c', [{ placement: TOP, percentage: 50 }, { placement: REST, percentage: 10 }]); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { biddingStrategy: 'LEGACY_FOR_SALES', dynamicBidding: { placementBidding: world.lanes.get('X-c') } } as never })) })
  const put = (body: object) => send('PATCH', '/campaigns/c/placements', body)
  const FULL = [{ placement: TOP, percentage: 50 }, { placement: REST, percentage: 10 }, { placement: PAGE, percentage: 30 }]

  it('a full list that takes an older wish back wins, waiting or at once', async () => {
    await put({ ...WINDOW, adjustments: [{ placement: TOP, percentage: 80 }, { placement: REST, percentage: 10 }] }); at(5)
    await put({ ...WINDOW, adjustments: FULL }); at(30); await drain(); await drain()
    expect(L(world.lanes.get('X-c'))).toEqual({ [TOP]: 50, [REST]: 10, [PAGE]: 30 })
    await put({ ...WINDOW, adjustments: [{ placement: TOP, percentage: 90 }, { placement: REST, percentage: 10 }, { placement: PAGE, percentage: 30 }] }); at(35)
    await put({ adjustments: FULL }); at(60); await drain()
    expect(L(world.lanes.get('X-c'))).toEqual({ [TOP]: 50, [REST]: 10, [PAGE]: 30 })
  })

  it('the bidding type goes as a change of the campaign with the same press, also alone, and an older wish of it never wins', async () => {
    const both = (await put({ ...WINDOW, partial: true, biddingStrategy: 'autoForSales', adjustments: [{ placement: TOP, percentage: 80 }] })).body
    expect(both.queued).toHaveLength(2); expect((await queueRow(both.outboundQueueId)).payload).not.toHaveProperty('act.biddingStrategy'); at(5)
    await inside(() => updateCampaignWithSync({ campaignId: 'c', patch: { biddingStrategy: 'LEGACY_FOR_SALES' }, actor: 'user:u-1', manual: true, applyImmediately: true })); await drain(); at(30); await drain()
    const type = async () => (await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } }))).biddingStrategy
    expect(await type()).toBe('LEGACY_FOR_SALES'); expect(L(world.lanes.get('X-c'))[TOP]).toBe(80)
    const alone = (await put({ ...WINDOW, adjustments: [], partial: true, biddingStrategy: 'manual' })).body
    expect(alone.queued).toHaveLength(1); at(60); await drain(); expect(await type()).toBe('MANUAL')
    expect((await queueRow(alone.queued[0].outboundQueueId)).syncStatus).toBe('SUCCESS')
  })

  it('a yes to a place question that is refused at its time waits again, with the reason', async () => {
    await question('q1', { type: 'placement_apply', op: 'set', value: 70, placement: TOP, campaignId: 'c' }, { entityType: 'CAMPAIGN', entityId: 'c' })
    await send('POST', '/suggestions/q1/apply', WINDOW); at(10); world.gate = () => denied('authority_pin'); at(21); await drain()
    expect(await asked('q1')).toMatchObject({ status: 'pending', decidedAt: null, appliedResult: { ok: false, error: expect.stringContaining('authority_pin') } })
  })

  it('the hourly plan does not write over a place the person just set: it waits with all of its places, and goes on after it', async () => {
    await put({ ...WINDOW, partial: true, adjustments: [{ placement: TOP, percentage: 80 }] }); at(5)
    const plan = (adjustments: Array<{ placement: string; percentage: number }>) => inside(() => updatePlacementBidding({ campaignId: 'c', adjustments, partial: true, actor: 'automation:rank-defend-s1' }))
    expect(await plan([{ placement: TOP, percentage: 200 }])).toMatchObject({ ok: false, reason: expect.stringContaining('a person\'s change is on its way') })
    // One write is one thing (from Top to the product page, say): never the half of it that does not wait.
    expect(await plan([{ placement: TOP, percentage: 200 }, { placement: PAGE, percentage: 40 }])).toMatchObject({ ok: false, deniedAt: 'persons_change' })
    expect(L(world.lanes.get('X-c'))).toEqual({ [TOP]: 50, [REST]: 10 })
    expect(await plan([{ placement: PAGE, percentage: 40 }])).toMatchObject({ ok: true })
    at(21); await drain(); expect(L(world.lanes.get('X-c'))).toEqual({ [TOP]: 80, [REST]: 10, [PAGE]: 40 })
  })
})

describe('a yes that makes something new is never run twice by itself', () => {
  const real = ACTION_HANDLERS.promote_to_exact!
  let made = 0, known = false
  beforeEach(() => { made = 0; known = false; ACTION_HANDLERS.promote_to_exact = async (_a, _c, meta) => { if (!(meta as { dryRun: boolean }).dryRun) made++; return known ? { type: 'promote_to_exact', ok: true, output: { skipped: 'already-exact', why: 'it is an exact keyword already' } } : { type: 'promote_to_exact', ok: true, output: { confirmed: 1 } } } })
  afterEach(() => { ACTION_HANDLERS.promote_to_exact = real })
  const yes = async () => { await question('q1', { type: 'promote_to_exact', query: 'new words' }, { entityType: 'SEARCH_TERM', entityId: 'X-c:new words' }); return idsOf((await send('POST', '/suggestions/q1/apply', WINDOW)).body)[0]! }
  const LOOK = expect.stringContaining('may have been made already')
  /** What the database holds when the process ends in the middle, 40 minutes ago. */
  const died = (id: string, waits: unknown) => inside(async () => {
    await db().adsRuleSuggestion.update({ where: { id: 'q1' }, data: { status: 'applied', appliedResult: waits as never } })
    await db().$executeRawUnsafe(`UPDATE "OutboundSyncQueue" SET "syncStatus" = 'IN_PROGRESS', "updatedAt" = "updatedAt" - interval '40 minutes' WHERE id = '${id}'`)
  })

  it('the process ended after it was made: it is asked again and says to look first; what Nexus can see was made counts as done', async () => {
    const id = await yes(), waits = (await asked('q1')).appliedResult; at(21); await drain(); expect(made).toBe(1)
    await died(id, waits); vi.useRealTimers(); await inside(() => reclaimCrashedAdWrites()); await drain()
    expect(made).toBe(1); expect((await queueRow(id)).syncStatus).toBe('FAILED')
    expect(await asked('q1')).toMatchObject({ status: 'pending', appliedResult: { ok: false, error: LOOK } })
    await died(id, waits); known = true; await inside(() => reclaimCrashedAdWrites())
    expect(made).toBe(1); expect((await asked('q1')).status).toBe('applied')
  })

  it('the note failed after it was made: the same', async () => {
    await yes(); at(21); world.endsAt = 'adsRuleSuggestion.updateMany'; await drain(); at(600); await drain()
    expect(made).toBe(1); expect(await asked('q1')).toMatchObject({ status: 'pending', appliedResult: { error: LOOK } })
  })

  it('no worker for a day: nothing was made, and the question waits again', async () => {
    const id = await yes(); await inside(() => db().$executeRawUnsafe(`UPDATE "OutboundSyncQueue" SET "createdAt" = "createdAt" - interval '25 hours' WHERE id = '${id}'`)); at(100); await drain()
    expect(made).toBe(0); expect(await asked('q1')).toMatchObject({ status: 'pending', decidedAt: null })
  })
})

describe('a person\'s own number in a yes', () => {
  const B = { type: 'bid_apply', op: 'incPct', value: 10, adTargetId: 't1' }

  it('is written as they typed it, past the largest step, with a warning; the answer names what was written', async () => {
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { maxBidChangePct: 20 } } as never })); await question('q1', B)
    const { body } = await send('POST', '/suggestions/q1/apply', { ...WINDOW, resultBidCents: 90 })
    expect(body).toMatchObject({ ok: true, result: { output: { newBidCents: 90 } }, warnings: [expect.stringContaining('157 %')] }); expect((await nexus()).t1).toEqual([90, null])
    expect((await queueRow(idsOf(body)[0]!)).payload).toMatchObject({ actor: 'user:u-1', manual: true })
    expect(await stop({ ids: idsOf(body) })).toMatchObject({ body: { ok: true } }); expect((await asked('q1')).status).toBe('pending')
  })

  it('past their own limit it asks first, and goes when they say so', async () => {
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { maxBidCents: 50, maxBudgetCents: 3000 } as never })); await question('q1', B)
    const no = await send('POST', '/suggestions/q1/apply', { ...WINDOW, resultBidCents: 90 })
    expect(no.body).toMatchObject({ ok: false, needsConfirmation: { limits: [expect.objectContaining({ limit: 'entity_bounds' })] } }); expect((await nexus()).t1).toEqual([35, null]); expect((await asked('q1')).status).toBe('pending')
    expect((await send('POST', '/suggestions/q1/apply', { ...WINDOW, resultBidCents: 90, confirmOwnLimits: true })).body.ok).toBe(true); expect((await nexus()).t1).toEqual([90, null])
    await question('q2', { type: 'budget_apply', op: 'incPct', value: 10, campaignId: 'c' }, { entityType: 'CAMPAIGN', entityId: 'c' })
    expect((await send('POST', '/suggestions/q2/apply', { ...WINDOW, resultBudgetEur: 2000 })).body).toMatchObject({ ok: false, needsConfirmation: expect.anything() }); expect(await budget('c')).toBe(20)
  })

  it('the rule\'s own number keeps its largest step, and the answer says so and what was written', async () => {
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { maxBidChangePct: 20 } } as never })); await question('q1', { ...B, value: 100 })
    const { body } = await send('POST', '/suggestions/q1/apply', WINDOW)
    expect(body).toMatchObject({ ok: true, stepped: { wantedCents: 70, bidCents: 42 }, result: { output: { newBidCents: 42 } } }); expect((await nexus()).t1).toEqual([42, null])
  })
})

describe('nothing automatic replaces or outlives a person\'s change that waits', () => {
  it.each([['their 20 seconds', WINDOW, 21], ['the 5 minutes', {}, 301]])('%s: a rule writes meanwhile; the person\'s cut arrives', async (_what, body, later) => {
    await send('PATCH', '/ad-targets/t2', { bidCents: 20, ...body }); at(5)
    expect(await rule('t2', 55)).toMatchObject({ ok: false, error: expect.stringMatching(/^not sent: a person's change is on its way/) })
    at(later); await drain(); expect(atAmazon().t2).toBe(20); expect((await nexus()).t2).toEqual([20, null])
    expect((await rule('t2', 55)).ok).toBe(true)
  })

  it('budgets, and a yes in the rule\'s name; another field of the same campaign is free', async () => {
    await send('PATCH', '/campaigns/c', { dailyBudget: 12, ...WINDOW })
    expect((await inside(() => updateCampaignWithSync({ campaignId: 'c', patch: { dailyBudget: 40 }, actor: `automation:${RULE}` }))).ok).toBe(false); expect(await budget('c')).toBe(12)
    expect((await inside(() => updateCampaignWithSync({ campaignId: 'c', patch: { biddingStrategy: 'MANUAL' }, actor: `automation:${RULE}` }))).ok).toBe(true)
    await question('q1', { type: 'bid_apply', op: 'set', value: 0.5, adTargetId: 't1' }); await send('POST', '/suggestions/q1/apply', WINDOW)
    expect((await rule('t1', 99)).ok).toBe(false); expect((await nexus()).t1).toEqual([50, null])
  })

  it('a stop still wins at once, and the person\'s bid is what comes back', async () => {
    await send('PATCH', '/ad-targets/t2', { bidCents: 20, ...WINDOW }); at(5)
    await inside(() => suppressCampaignBids('c', { actor: 'automation:rank-defend-suppress', reason: 'test' })); await drain()
    expect(atAmazon().t2).toBe(2); expect((await nexus()).t2).toEqual([2, 20])
  })

  it('a person\'s newer change replaces the older one, as before', async () => {
    await send('PATCH', '/ad-targets/t2', { bidCents: 20, ...WINDOW }); at(5); await send('PATCH', '/ad-targets/t2', { bidCents: 25, ...WINDOW }); at(26); await drain()
    expect(world.sent.filter((s) => s.id === 'X-t2')).toEqual([{ id: 'X-t2', cents: 25 }])
  })
})

describe('who may stop', () => {
  it('who made it, with the right to see the ads; anybody else needs the right of that change', async () => {
    vi.stubEnv('NEXUS_RBAC_MODE', 'enforce')
    const mine = async () => { who.id = 'u-1'; who.permissions = ['ads.view', 'ads.bids.edit']; return (await send('PATCH', '/ad-targets/t1', { bidCents: 50, ...WINDOW })).body }
    const one = await mine(); who.permissions = ['ads.view']; expect((await stop({ pressId: one.pressId })).status).toBe(200)
    const two = await mine(); who.id = 'u-2'; who.permissions = ['ads.view', 'ads.budgets.edit']
    expect(await stop({ pressId: two.pressId })).toMatchObject({ status: 403, body: { ok: false, error: 'not_yours' } }); expect((await send('DELETE', `/mutations/${two.outboundQueueId}`)).status).toBe(403)
    who.permissions = ['ads.view', 'ads.bids.edit']; expect((await stop({ pressId: two.pressId })).status).toBe(200)
  })
})
