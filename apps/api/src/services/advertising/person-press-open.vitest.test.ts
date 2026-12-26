/**
 * A press of a person that is still being queued: a stop by its id holds the lines that are not there yet and takes back those
 * that are, also when the page never heard the answer (it names the press itself); and a press whose process ended in the middle
 * is not sent half. The real routes, services, queue rows and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts).
 * Every name is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, closeWorld, db, dbMock, gateMock, inside, meanwhile, member, nexus, OPEN, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P', region: 'EU' }) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), isAutomationHalted: async () => false }))

const { updateAdTargetWithSync, updateCampaignWithSync } = await import('./ads-mutation.service.js')
const { inPress, personsWindow } = await import('./person-window.js')
const { listChanges } = await import('./ads-changes.service.js')
const { notifyAutomation } = await import('./ads-automation-notify.service.js')
const { stopLeftPresses } = await import('./left-presses.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
await import('./automation-action-handlers.js')

type Json = Record<string, any>
const RULE = 'c0123456789abcdefghijklmn', WINDOW = { stopWindow: 'person' } as const
const start = Date.now()
const at = (seconds: number) => vi.setSystemTime(start + seconds * 1000)
const drain = () => inside(() => drainAdsSyncOnce(500))
let app: FastifyInstance
/** Who is signed in; null: with every right, as the live site's own hook says it (lib/auth/rbac-hook.ts). */
const who = { id: 'u-1', permissions: null as string[] | null }
const send = async (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/advertising${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as Json } }
const stop = (what: { pressId: string } | { ids: string[] }) => send('POST', '/mutations/stop', what)
const question = (id: string, action: object, more: object = {}) => inside(() => db().adsRuleSuggestion.create({ data: { id, ruleId: RULE, ruleName: 'Test rule', marketplace: 'IT', entityType: 'AD_TARGET', entityId: 't1', proposedAction: action, proposedKey: id, status: 'pending', ...more } as never }))
const asked = (id: string) => inside(() => db().adsRuleSuggestion.findUniqueOrThrow({ where: { id } }))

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
  vi.useFakeTimers({ toFake: ['Date'] }); at(0)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const lines = async (n: number) => {
  await inside(() => db().adTarget.createMany({ data: Array.from({ length: n }, (_, k) => ({ id: `b${k}`, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `word ${k}`, externalTargetId: `X-b${k}`, bidCents: 50 })) as never }))
  return Array.from({ length: n }, (_, k) => ({ adTargetId: `b${k}`, bidCents: 60 }))
}
const bids = async () => (await inside(() => db().adTarget.findMany({ where: { id: { startsWith: 'b' } }, select: { bidCents: true } }))).map((t) => t.bidCents)
const rows = (syncStatus?: string) => inside(() => db().outboundSyncQueue.count({ where: syncStatus ? { syncStatus: syncStatus as never } : {} }))
const until = async (what: () => Promise<boolean>) => { for (let i = 0; i < 2_000 && !(await what()); i++) await new Promise((done) => { setTimeout(done, 5) }) }
const bid = (adTargetId: string, bidCents: number) => updateAdTargetWithSync({ adTargetId, patch: { bidCents }, actor: 'user:u-1', manual: true, ...WINDOW })
/** The person's request, up to `work`; the process ends there: nobody closes the press, and nobody gets an answer. */
const endsAfter = (work: () => Promise<unknown>) => inside(() => new Promise<string>((there, failed) => { void inPress(WINDOW, 'user:u-1', async () => { await work(); there(personsWindow()!.press.id); await new Promise(() => undefined) }).catch(failed) }))

describe('a stop while the press is still being queued', () => {
  it('by the id the page gave it: no more lines are added, those that are there go back, and the answer says so', async () => {
    vi.useRealTimers(); const entries = await lines(40), pressId = uuid(1)
    const pressed = send('POST', '/ad-targets/bulk-bid', { ...WINDOW, pressId, entries })
    await until(async () => (await rows()) >= 5)
    const stopped = await stop({ pressId })
    expect(stopped).toMatchObject({ status: 200, body: { ok: true } }); expect(stopped.body.count).toBeGreaterThanOrEqual(5); expect(stopped.body.count).toBeLessThan(40)
    const { body } = await pressed
    expect(body).toMatchObject({ pressId, stopped: true, stopUntil: null, applied: stopped.body.count, failed: 40 - stopped.body.count })
    expect(body.outcomes.at(-1)).toMatchObject({ ok: false, error: 'not sent: this was stopped while it was still being sent' })
    expect(body.outcomes[0]).toMatchObject({ ok: true, stopUntil: null })
    expect(await rows()).toBe(stopped.body.count); expect(await rows('PENDING')).toBe(0); expect(new Set(await bids())).toEqual(new Set([50]))
    expect((await stop({ pressId })).body).toMatchObject({ ok: false, error: 'nothing_to_stop' })
  })
  it('before its first line: nothing of it is ever queued; somebody else without the right may not', async () => {
    let go = () => undefined as void; const gate = new Promise<void>((done) => { go = done }); let id = ''
    const pressed = inside(() => inPress(WINDOW, 'user:u-1', async () => { id = personsWindow()!.press.id; await gate; return bid('t1', 90) }))
    await until(async () => id !== '')
    vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); who.id = 'u-2'; who.permissions = ['ads.view']; expect(await stop({ pressId: id })).toMatchObject({ status: 403, body: { error: 'not_yours' } })
    who.id = 'u-1'; expect((await stop({ pressId: id })).body).toMatchObject({ ok: true, count: 0 })
    go(); expect(await pressed).toMatchObject({ ok: false, error: expect.stringMatching(/^not sent:/) })
    expect((await nexus()).t1).toEqual([35, null]); expect(await rows()).toBe(0)
  })
})

describe('the id the page gives a press', () => {
  it('is the press\'s; the same one again is refused with words, and says how the first one stands', async () => {
    const one = { ...WINDOW, pressId: uuid(2), bidCents: 90 }
    expect((await send('PATCH', '/ad-targets/t1', one)).body).toMatchObject({ ok: true, pressId: uuid(2) })
    expect(await send('PATCH', '/ad-targets/t2', one)).toMatchObject({ status: 409, body: { ok: false, error: 'press_id_used', message: expect.stringContaining('A new press needs a new id'), press: { pressId: uuid(2), open: false, stopped: false, lines: 1, stopUntil: expect.any(String) } } })
    expect((await nexus()).t2).toEqual([60, null])
    expect((await stop({ pressId: uuid(2) })).body).toMatchObject({ ok: true, count: 1 }); expect((await nexus()).t1).toEqual([35, null])
  })
  it('is a UUID, and without one the server names it', async () => {
    for (const pressId of ['x', 7, 'press_1']) expect(await send('PATCH', '/ad-targets/t1', { ...WINDOW, pressId, bidCents: 90 })).toMatchObject({ status: 400, body: { error: 'press_id_invalid' } })
    expect((await nexus()).t1).toEqual([35, null])
    expect((await send('PATCH', '/ad-targets/t1', { ...WINDOW, bidCents: 90 })).body.pressId).toMatch(/^press_/)
  })
})

describe('a stop that is quicker than its press', () => {
  const asPressed = { ...WINDOW, pressId: uuid(3), bidCents: 90 }
  it('is kept: when the press comes, nothing of it is done, and the answer says that it was stopped', async () => {
    expect(await stop({ pressId: uuid(3) })).toMatchObject({ status: 200, body: { ok: true, count: 0, stopped: [] } })
    expect((await stop({ pressId: uuid(3) })).body).toMatchObject({ ok: true, count: 0 }) // they press Stop again
    expect(await send('PATCH', '/ad-targets/t1', asPressed)).toMatchObject({ status: 409, body: { ok: false, error: 'press_stopped', stopped: true, stopUntil: null, pressId: uuid(3), message: expect.stringContaining('nothing was changed') } })
    at(30); await drain(); expect([await rows(), (await nexus()).t1, world.sent]).toEqual([0, [35, null], []])
  })
  it('only for who may change ads, only for a UUID, and never over an id somebody has; it is another person\'s press that is not touched by it', async () => {
    vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); who.permissions = ['ads.view']
    expect((await stop({ pressId: uuid(3) })).status).toBe(404)
    who.permissions = ['ads.view', 'ads.bids.edit']; expect((await stop({ pressId: 'nobody' })).status).toBe(404)
    expect(await inside(() => db().adPress.count())).toBe(0)
    who.id = 'u-2'; expect((await stop({ pressId: uuid(3) })).status).toBe(200)
    who.id = 'u-1'; expect(await send('PATCH', '/ad-targets/t1', asPressed)).toMatchObject({ status: 409, body: { error: 'press_id_used' } })
  })
  it('an id of another business stays theirs: nothing is found, and their press is as it was', async () => {
    await member('u-9', 'other_business'); vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    const { withWorkspace } = await import('../../lib/workspace-context.js'), { contextualDatabase } = await import('../../lib/database-context.js')
    const theirs = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: 'other_business', actorUserId: null, membershipId: null, roleKeys: [] }, work), scoped = contextualDatabase(world.database!.client as never) as unknown as ReturnType<typeof db>
    await theirs(() => scoped.adPress.createMany({ data: [{ id: uuid(4), pressedBy: 'user:u-9', aliveAt: new Date() }] }))
    try {
      expect((await stop({ pressId: uuid(4) })).status).toBe(404)
      expect(await theirs(() => scoped.adPress.findMany({ select: { id: true, stoppedAt: true } }))).toEqual([{ id: uuid(4), stoppedAt: null }])
    } finally { await theirs(() => scoped.adPress.deleteMany({})) }
  })
  it('an id whose press did come, and was stopped by Nexus or by them, is a used one: nobody hears that they stopped it before it was sent', async () => {
    const left = await endsAfter(() => bid('t1', 90)); at(300); await drain()
    await inside(() => db().adPress.updateMany({ where: { id: left }, data: { id: uuid(10) } }))
    expect(await send('PATCH', '/ad-targets/t1', { ...asPressed, pressId: uuid(10) })).toMatchObject({ status: 409, body: { error: 'press_id_used', press: { stopped: true } } })
    await send('PATCH', '/ad-targets/t1', { ...asPressed, pressId: uuid(11) }); await stop({ pressId: uuid(11) })
    expect(await send('PATCH', '/ad-targets/t1', { ...asPressed, pressId: uuid(11) })).toMatchObject({ status: 409, body: { error: 'press_id_used' } })
  })
  it('the rows of presses go after a week, also of one that never came', async () => {
    await stop({ pressId: uuid(5) }); await send('PATCH', '/ad-targets/t1', { ...WINDOW, pressId: uuid(6), bidCents: 40 })
    at(6 * 86_400); await inside(() => stopLeftPresses(new Date())); expect(await inside(() => db().adPress.count())).toBe(2)
    at(8 * 86_400); await inside(() => stopLeftPresses(new Date())); expect(await inside(() => db().adPress.count())).toBe(0)
  })
})

describe('a yes that is stopped before it is marked as answered stays a question', () => {
  const YES = { type: 'bid_apply', op: 'set', value: 0.5, adTargetId: 't1' }
  it('stopped right after its bid was queued; and one that is marked first is asked again by the stop', async () => {
    await question('q1', YES)
    meanwhile('advertisingActionLog.create', 1, () => stop({ pressId: uuid(7) }))
    const { body } = await send('POST', '/suggestions/q1/apply', { ...WINDOW, pressId: uuid(7) })
    expect(body).toMatchObject({ ok: false, stopped: true, stopUntil: null, error: expect.stringMatching(/^not sent: this was stopped/) })
    expect((await asked('q1')).status).toBe('pending'); expect((await nexus()).t1).toEqual([35, null]); expect(await rows('PENDING')).toBe(0)
    expect((await send('POST', '/suggestions/q1/apply', { ...WINDOW, pressId: uuid(8) })).body.ok).toBe(true); expect((await asked('q1')).status).toBe('applied')
    await stop({ pressId: uuid(8) }); expect((await asked('q1')).status).toBe('pending')
  })
  it('several yes of one press, stopped at any moment: never one that reads as answered with nothing behind it', async () => {
    vi.useRealTimers(); const { applySuggestion } = await import('./ads-suggestion-decide.service.js'), { stopPress } = await import('./stop-writes.js')
    await lines(5); for (let k = 0; k < 5; k++) await question(`m${k}`, { ...YES, adTargetId: `b${k}`, value: 0.6 }, { entityId: `b${k}` })
    let some = 0
    for (let round = 0; round < 12; round++) {
      await inside(async () => { await db().adsRuleSuggestion.updateMany({ data: { status: 'pending', decidedAt: null } }); await db().adTarget.updateMany({ where: { id: { startsWith: 'b' } }, data: { bidCents: 50 } }); await db().adMutation.deleteMany({}); await db().outboundSyncQueue.deleteMany({}) })
      let opened = (_id: string) => undefined as void; const open = new Promise<string>((done) => { opened = done })
      const pressed = inside(() => inPress(WINDOW, 'user:u-1', async () => { opened(personsWindow()!.press.id); for (let k = 0; k < 5; k++) await applySuggestion(`m${k}`, {}, 'user:u-1', { stopWindow: 'person' }) }))
      const id = await open; await new Promise((done) => { setTimeout(done, 20 + round * 25) }); const stopped = await inside(() => stopPress(id)); await pressed
      expect(stopped).toMatchObject({ ok: true, error: null }); some += stopped.count
      expect([await rows('PENDING'), await inside(() => db().adsRuleSuggestion.count({ where: { status: 'applied' } }))]).toEqual([0, 0])
    }
    expect(some).toBeGreaterThan(0)
  })
  it('a yes that makes something new, stopped before it was queued: it says so, and the question waits', async () => {
    const { ACTION_HANDLERS } = await import('../automation-rule.service.js'), real = ACTION_HANDLERS.promote_to_exact!, made: boolean[] = []
    ACTION_HANDLERS.promote_to_exact = async (_a, _c, meta) => { made.push(!(meta as { dryRun: boolean }).dryRun); return { type: 'promote_to_exact', ok: true, output: { confirmed: 1 } } }
    try {
      await question('q2', { type: 'promote_to_exact', query: 'new words' }, { entityType: 'SEARCH_TERM', entityId: 'X-c:new words' }); meanwhile('adsRuleSuggestion.findUnique', 1, () => stop({ pressId: uuid(12) }))
      expect((await send('POST', '/suggestions/q2/apply', { ...WINDOW, pressId: uuid(12) })).body).toMatchObject({ ok: false, stopped: true, stopUntil: null, error: expect.stringMatching(/^not sent: this was stopped/) })
      at(60); await drain(); expect([(await asked('q2')).status, await rows(), made]).toEqual(['pending', 0, [false]])
    } finally { ACTION_HANDLERS.promote_to_exact = real }
  })
  it('a yes to a price of the Tracker, or to a plan of the AI: the same', async () => {
    const { applyProposal } = await import('./kt7-apply.service.js'), { approveDecision } = await import('./autopilot/decisions.js'), { inPersonsWindow } = await import('./person-window.js'), { stopPress } = await import('./stop-writes.js')
    await inside(async () => {
      await db().keywordBidProposal.deleteMany({}); await db().autopilotPlan.deleteMany({})
      await db().keywordBidProposal.create({ data: { id: 'p1', marketplace: 'IT', term: 'kw t1', requestedBidCents: 50, matchedTargets: 1, matchedCampaigns: 1, actionableTargets: 1, actionableCampaigns: 1, excludedByReason: {}, targetIds: ['t1'], commitmentCents: 0, ceilingVerdict: 'OK', ceilingMessage: '', confirmationText: '', status: 'PROPOSED' } as never })
      await db().autopilotPlan.create({ data: { id: 'plan', name: 'Test plan', marketplace: 'IT', enabled: true, autonomy: 'PROPOSE', goal: 'PROFIT', decisions: { create: { id: 'd1', cycle: 'fast', module: 'budget', campaignId: 'c', action: 'BUDGET_UP', before: { cents: 2000 }, after: { cents: 2500 }, reason: 'test', status: 'PROPOSED' } } } as never })
    })
    const stoppedAfterItsWrite = (about: object, yes: () => Promise<unknown>) => inside(() => inPress(WINDOW, 'user:u-1', async () => {
      const id = personsWindow()!.press.id; meanwhile('advertisingActionLog.create', 1, () => inside(() => stopPress(id)))
      return (await inPersonsWindow(WINDOW, yes, about)).result
    }))
    expect(await stoppedAfterItsWrite({ proposalId: 'p1' }, () => applyProposal({ proposalId: 'p1' }))).toMatchObject({ ok: false, refusalCode: 'stopped' })
    expect((await inside(() => db().keywordBidProposal.findUniqueOrThrow({ where: { id: 'p1' } }))).status).toBe('PROPOSED')
    expect(await stoppedAfterItsWrite({ decisionId: 'd1' }, () => approveDecision('d1'))).toMatchObject({ ok: false, refused: true })
    expect((await inside(() => db().autopilotDecision.findUniqueOrThrow({ where: { id: 'd1' } }))).status).toBe('PROPOSED')
    expect(await rows('PENDING')).toBe(0); expect((await nexus()).t1).toEqual([35, null])
  })
})

it('places of a press that was stopped before they were queued: the same words as everywhere, not an error', async () => {
  world.lanes.set('X-c', [{ placement: 'PLACEMENT_TOP', percentage: 50 }]); meanwhile('campaign.findUnique', 1, () => stop({ pressId: uuid(9) }))
  const { status, body } = await send('PATCH', '/campaigns/c/placements', { ...WINDOW, pressId: uuid(9), partial: true, adjustments: [{ placement: 'PLACEMENT_TOP', percentage: 80 }] })
  expect(status).toBeLessThan(500); expect(body).toMatchObject({ ok: false, mode: 'blocked', stopped: true, stopUntil: null, reason: expect.stringMatching(/^not sent: this was stopped/) }); expect(await rows()).toBe(0)
})

describe('the process ends in the middle of a press', () => {
  it('one that closed well, or spoke again, between the look of the sweeper and its stop is left alone', async () => {
    const { stopLeft } = await import('./stop-writes.js'), asLeft = () => ({ why: 'not sent: test', silentSince: new Date(Date.now() - 180_000) })
    const id = await inside(() => inPress(WINDOW, 'user:u-1', async () => { await bid('t1', 90); return personsWindow()!.press.id })); at(300)
    expect(await inside(() => stopLeft(id, asLeft()))).toMatchObject({ ok: false, error: 'nothing_to_stop' }); expect((await nexus()).t1).toEqual([90, null]); await drain(); expect(world.sent).toEqual([{ id: 'X-t1', cents: 90 }])
    const open = await endsAfter(() => bid('t2', 95)); at(500); await inside(() => db().adPress.update({ where: { id: open }, data: { aliveAt: new Date() } }))
    expect((await inside(() => stopLeft(open, asLeft()))).ok).toBe(false); expect((await nexus()).t2).toEqual([95, null])
  })
  it('a press that lives, but was silent for minutes: Nexus stopped it, and the answer says that Nexus did', async () => {
    let go = () => undefined as void, there = () => undefined as void; const gate = new Promise<void>((done) => { go = done }), reached = new Promise<void>((done) => { there = done })
    const pressed = inside(() => inPress(WINDOW, 'user:u-1', async () => { const one = await bid('t1', 90); there(); await gate; return [one, await bid('t2', 95)] }))
    await reached; at(240); await drain(); go()
    const [one, two] = await pressed; expect(one).toMatchObject({ ok: true, stopUntil: null }); expect(two).toMatchObject({ ok: false, error: expect.stringMatching(/^not sent: .*so Nexus stopped it/) })
    expect(await nexus()).toMatchObject({ t1: [35, null], t2: [60, null] }); at(4_000); await drain(); expect(world.sent).toEqual([])
  })
  it('a sign of life that arrives while the press closes well: it was not stopped, and nobody says so', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: Date.now() })
    let press!: ReturnType<typeof personsWindow> & object, late = () => undefined as void, there = () => undefined as void
    const closed = new Promise<void>((done) => { late = done }), beat = new Promise<void>((done) => { there = done })
    const pressed = await inside(() => inPress(WINDOW, 'user:u-1', async () => {
      press = personsWindow()!; const one = await bid('t1', 90)
      meanwhile('adPress.updateMany', 1, () => { there(); return closed }, true); vi.advanceTimersByTime(20_000); await beat
      return one
    }))
    expect(pressed).toMatchObject({ ok: true, stopUntil: expect.any(String) })
    late(); await new Promise((done) => { setTimeout(done, 400) }); expect(press.press.stopped).toBeUndefined()
  })
  const budget = (campaignId: string, dailyBudget: number, transfer?: string) => updateCampaignWithSync({ campaignId, patch: { dailyBudget }, actor: 'user:u-1', manual: true, transfer, ...WINDOW } as never)
  const budgets = () => inside(async () => (await db().campaign.findMany({ where: { id: { in: ['c', 'c2', 'c3'] } }, orderBy: { id: 'asc' } })).map((c) => Number(c.dailyBudget)))
  const three = async () => { vi.mocked(notifyAutomation).mockClear(); for (const id of ['c2', 'c3']) await inside(() => db().campaign.create({ data: { id, name: `Campaign ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: `X-${id}`, dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } as never })) }
  const notices = () => vi.mocked(notifyAutomation).mock.calls.map(([n]) => n).filter((n) => n.type === 'ads_press_left')
  const transfer = (fromId: string, toId: string) => send('POST', '/budget-transfer', { fromId, toId, cents: 500, ...WINDOW })
  it('budgets that were not moved from one to another, one lower and one higher: all of them go back, but for the newer one', async () => {
    await three(); await endsAfter(async () => { await budget('c', 10); await budget('c2', 60) })
    at(60); await send('PATCH', '/campaigns/c', { dailyBudget: 18, ...WINDOW }); at(90); await drain(); at(300); await drain(); at(340); await drain()
    expect(await budgets()).toEqual([18, 20, 20]); expect(notices()).toEqual([])
    expect(await inside(() => db().adMutation.count({ where: { entityId: 'c2', state: { not: 'CANCELLED' } } }))).toBe(0)
  })
  it('the same, and what the one lost the other got: that alone is no move of money', async () => {
    await three(); await endsAfter(async () => { await budget('c', 15); await budget('c2', 25) })
    at(60); await send('PATCH', '/campaigns/c', { dailyBudget: 18, ...WINDOW }); at(90); await drain(); at(300); await drain(); at(340); await drain()
    expect(await budgets()).toEqual([18, 20, 20])
  })
  it('a real move, its process ended before the answer, and moved on by a second one: the sum stays', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: Date.now() })
    await three(); const both = new Promise<void>((there) => { meanwhile('advertisingActionLog.create', 2, () => { there(); return new Promise(() => undefined) }) })
    void transfer('c', 'c2'); await both
    at(60); expect((await transfer('c2', 'c3')).status).toBe(200); at(90); await drain(); at(300); await drain(); at(340); await drain()
    expect(await budgets()).toEqual([15, 20, 25]); expect(notices()).toHaveLength(1)
  })
  it('a move that lives, was silent for minutes, and a newer change stands on it: the answer says that it is sent, and never to send it again', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: Date.now() }); await three()
    let go = () => undefined as void; const gate = new Promise<void>((done) => { go = done })
    const both = new Promise<void>((there) => { meanwhile('advertisingActionLog.create', 2, () => { there(); return gate }) }), moving = transfer('c', 'c2'); await both
    at(200); expect((await send('PATCH', '/campaigns/c2', { dailyBudget: 26, ...WINDOW })).status).toBe(200); at(240); await drain(); expect(notices()).toHaveLength(1); at(241); go()
    const { status, body } = await moving
    expect(status).toBe(200); expect(body).toMatchObject({ ok: true, stopped: false, stopUntil: null, note: 'It is sent. Look at both budgets.', from: { stopUntil: null }, to: { stopUntil: null } })
    expect(JSON.stringify(body)).not.toMatch(/again|Nexus stopped/i); expect(body.stoppedWhy).toBeUndefined()
    at(300); await drain(); at(340); await drain(); expect(await budgets()).toEqual([15, 26, 20])
    expect(await inside(() => db().adMutation.count({ where: { entityId: 'c', field: 'dailyBudget', state: 'APPLIED' } }))).toBe(1)
  })
  it('one more line of such a press is not sent, and its words do not say to send it again', async () => {
    await three(); let last: Json = {}
    await inside(() => inPress(WINDOW, 'user:u-1', async () => {
      await budget('c', 15, 'move'); await budget('c2', 25, 'move'); at(200); await send('PATCH', '/campaigns/c2', { dailyBudget: 26, ...WINDOW }); at(240); await drain()
      last = await budget('c3', 21) as never
    }))
    expect(last).toMatchObject({ ok: false, error: expect.stringMatching(/^not sent: .*Look at both budgets/) }); expect(last.error).not.toMatch(/again/i); expect(await budgets()).toEqual([15, 26, 20])
  })
  it('money that was moved on by a newer change is not taken back: the sum stays, the change log and a notice say it', async () => {
    await three(); await endsAfter(async () => { await budget('c', 15, 'move'); await budget('c2', 25, 'move'); await bid('t1', 90) })
    at(60); expect((await send('POST', '/budget-transfer', { fromId: 'c2', toId: 'c3', cents: 500, ...WINDOW })).status).toBe(200)
    at(90); await drain(); at(300); await drain(); at(340); await drain(); at(700); await drain()
    expect(await budgets()).toEqual([15, 20, 25]); expect((await nexus()).t1).toEqual([35, null]) // its bid went back
    const sent = await inside(() => db().adMutation.findMany({ where: { field: 'dailyBudget', state: 'APPLIED' }, orderBy: { createdAt: 'asc' }, select: { entityId: true, intendedValue: true } }))
    expect(sent).toEqual([{ entityId: 'c', intendedValue: '15' }, { entityId: 'c2', intendedValue: '20' }, { entityId: 'c3', intendedValue: '25' }])
    expect(notices()).toEqual([expect.objectContaining({ severity: 'warn', body: expect.stringMatching(/Test campaign: €20\.00 → €15\.00\nCampaign c2: €20\.00 → €25\.00\n/) })])
    const { items } = await inside(() => listChanges({ campaignId: 'c' } as never)) as { items: Json[] }
    expect(items.find((i) => i.field === 'dailyBudget')?.reason).toMatch(/Nexus was restarted while you sent it, and a newer change of these budgets stands on it/)
  })

  it('while its process lives it waits; then nothing of it is sent, every bid is the old one, and the change log says why', async () => {
    const id = await endsAfter(async () => { await bid('t1', 90); await bid('t2', 95) })
    at(60); await drain(); expect(await rows('PENDING')).toBe(2)
    at(170); await inside(() => db().adPress.update({ where: { id }, data: { aliveAt: new Date() } })) // it said again that it lives
    at(300); await drain(); expect(await rows('PENDING')).toBe(2)
    at(400); await drain()
    expect(await rows('CANCELLED')).toBe(2); expect(await nexus()).toMatchObject({ t1: [35, null], t2: [60, null] })
    const { items } = await inside(() => listChanges({ campaignId: 'c' } as never)) as { items: Json[] }
    expect(items.map((i) => [i.reason, i.newValue])).toEqual(expect.arrayContaining([['not sent: Nexus was restarted while you sent it', '90'], ['not sent: Nexus was restarted while you sent it', '95']]))
    at(4_000); await drain(); expect(world.sent).toEqual([])
  })
  it('a bid they changed again after it stays, and only that one is sent; a question they had said yes to waits again', async () => {
    await question('q1', { type: 'bid_apply', op: 'setValue', value: 0.5, adTargetId: 't2' }, { entityId: 't2' })
    const { applySuggestion } = await import('./ads-suggestion-decide.service.js')
    await endsAfter(async () => { await bid('t1', 90); await applySuggestion('q1', {}, 'user:u-1', { stopWindow: 'person' } as never) })
    expect((await asked('q1')).status).toBe('applied')
    at(30); await send('PATCH', '/ad-targets/t1', { bidCents: 70, ...WINDOW }); at(60); await drain(); at(400); await drain()
    expect(world.sent).toEqual([{ id: 'X-t1', cents: 70 }]); expect(await nexus()).toMatchObject({ t1: [70, null], t2: [60, null] }); expect((await asked('q1')).status).toBe('pending')
  })
  it('its lines are held even when they cannot be taken back at once', async () => {
    const id = await endsAfter(() => bid('t1', 90))
    // Two hours without a look, and the stop itself fails: its line is due, and still not sent.
    await inside(() => db().adPress.update({ where: { id }, data: { aliveAt: new Date(start + 10_000_000) } }))
    at(8_000); await drain(); expect(world.sent).toEqual([]); expect(await rows('PENDING')).toBe(1)
  })
})

it('a line that was saved although its save said no is no part of the answer: it is stopped, not left with the late time', async () => {
  await inside(() => inPress(WINDOW, 'user:u-1', async () => { await bid('t1', 90); await bid('t2', 95); personsWindow()!.press.waiting.pop() }))
  expect(await rows('CANCELLED')).toBe(1); expect(await nexus()).toMatchObject({ t1: [90, null], t2: [60, null] })
  at(30); await drain(); at(4_000); await drain(); expect(world.sent).toEqual([{ id: 'X-t1', cents: 90 }])
})
