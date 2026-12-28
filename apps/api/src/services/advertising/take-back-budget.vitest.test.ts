/**
 * "Take back" of a budget the same day, and the truth about every "Take back" (the real routes, the real gate, the real worker; Amazon is caught):
 *   the opening   a day opens at the budget it began with, also when its first change was taken back: the way back there needs no question
 *   the press     what the worker would refuse is refused at the press: nothing is written, and the answer says why
 *   the end       a way back that did not arrive after all is no way back: the mark goes, the log says "Not taken back", it can be pressed again
 * Made-up names and amounts.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeWorld, db, denied, inside, meanwhile, OPEN, openWorld, resetWorld, world, type GateAsk } from '../../test-support/low-bid-world.js'

const shop = vi.hoisted(() => ({ budgets: [] as number[], refuses: null as string | null }))
vi.mock('../../db.js', async () => (await import('../../test-support/low-bid-world.js')).dbMock())
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/low-bid-world.js')).queueMock())
vi.mock('./ads-write-gate.js', async (original) => (await import('../../test-support/low-bid-world.js')).gateMock(original as never))
vi.mock('./ads-api-client.js', async (original) => ({
  ...(await (await import('../../test-support/low-bid-world.js')).amazonMock(original as never)),
  updateCampaign: async (_ctx: unknown, _id: string, p: { dailyBudget?: number }) => { if (shop.refuses) return { ok: false, mode: 'live', rawResponse: null, error: shop.refuses }; if (p.dailyBudget != null) shop.budgets.push(p.dailyBudget); return { ok: true, mode: 'live', rawResponse: {} } },
}))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P', region: 'EU' }) }))
vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 })

const real = await vi.importActual<typeof import('./ads-write-gate.js')>('./ads-write-gate.js'), { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js'), { updateCampaignWithSync, updateAdTargetWithSync } = await import('./ads-mutation.service.js')
let app: FastifyInstance
beforeAll(async () => {
  vi.stubEnv('NEXUS_AMAZON_ADS_MODE', 'live'); await openWorld(); app = Fastify()
  app.addHook('preHandler', (request, _r, done) => { Object.assign(request, { authUser: { id: 'kim' }, __rbacResolved: { isOwner: true, permissions: new Set() } }); void inside(async () => done()) })
  await app.register((await import('../../routes/advertising.routes.js')).default, { prefix: '/api' }); await app.ready()
  await inside(() => db().amazonAdsConnection.create({ data: { profileId: 'P', marketplace: 'IT', region: 'EU', mode: 'production', writesEnabledAt: new Date(), isActive: true } as never }))
})
afterAll(async () => { vi.unstubAllEnvs(); await app?.close(); await closeWorld() })
beforeEach(async () => { await resetWorld(); shop.budgets = []; shop.refuses = null; world.fail = null; world.gate = ((ask: never) => real.checkAdsWriteGate(ask)) as never })

const drain = () => inside(async () => { await db().outboundSyncQueue.updateMany({ where: { syncStatus: 'PENDING' }, data: { holdUntil: new Date(Date.now() - 1000), nextRetryAt: null } }); await drainAdsSyncOnce() })
const undo = async (id: string) => { const r = await app.inject({ method: 'POST', url: `/api/advertising/changes/${id}/undo`, payload: {} }); return { status: r.statusCode, body: r.json() as { ok: boolean; reversed: number; reason?: string } } }
const budget = () => inside(async () => Number((await db().campaign.findUniqueOrThrow({ where: { id: 'c' } })).dailyBudget)), row = (id: string) => inside(() => db().advertisingActionLog.findUniqueOrThrow({ where: { id } }))
/** A person sets the budget, past a limit with their yes, and it arrives. */
const set = async (from: number, to: number, by = { actor: 'user:kim', manual: true }) => { const r = await inside(async () => { await db().campaign.update({ where: { id: 'c' }, data: { dailyBudget: from } }); return updateCampaignWithSync({ campaignId: 'c', patch: { dailyBudget: to }, applyImmediately: true, confirmOwnLimits: true, ...by } as never) }); expect(r.error).toBeNull(); await drain(); return r.actionLogId! }
const older = (id: string, hours: number) => inside(() => db().advertisingActionLog.update({ where: { id }, data: { createdAt: new Date(Date.now() - hours * 3_600_000) } }))
const line = async (id: string) => { const r = await app.inject({ method: 'GET', url: '/api/advertising/changes?entityId=c&limit=20' }); return (r.json() as { items: Array<{ undoActionLogId: string | null; undoable: boolean; reason: string | null }> }).items.find((x) => x.undoActionLogId === id) }

describe('the same day', () => {
  it.each([[10, 13], [10, 16], [10, 20], [20, 30], [40, 60], [40, 28], [40, 25], [40, 80]])('🔴 %s → %s and back: Amazon gets the old budget, without a question', async (from, to) => {
    const id = await set(from, to); expect(await undo(id)).toMatchObject({ status: 200, body: { ok: true, reversed: 1 } }); await drain()
    expect([shop.budgets, await budget(), !!(await row(id)).rolledBackAt]).toEqual([[to, from], from, true])
  })
  it('🔴 the day goes on from the budget it began with: after 10 → 20 → 10 a rule may set 20, and no more', async () => {
    const id = await set(10, 20); await undo(id); await drain()
    const may = (cents: number) => inside(() => real.budgetDayMoveDenial({ campaignId: 'c', currentBudgetCents: 1000, intendedCents: cents, previousValueCents: 1000, actor: 'automation:rule-x' }))
    expect([await may(2000), (await may(2001))?.allowed, await may(700), (await may(699))?.allowed]).toEqual([null, false, null, false])
  })
})
describe('🔴 the raise of a budget schedule, taken back the same day', () => {
  const PLAN = { actor: 'automation:budget-schedule-s1', manual: false }
  it.each([[35, 50.75], [20, 30], [10, 20]])('%s → %s and back: the old budget arrives', async (from, to) => {
    const id = await set(from, to, PLAN); expect((await undo(id)).body.reversed).toBe(1); await drain(); expect([shop.budgets, await budget(), !!(await row(id)).rolledBackAt]).toEqual([[to, from], from, true])
  })
  it('what it gave back is still no beginning of a day: a person who wants the raised one again is told at the press', async () => {
    const up = await set(20, 40, PLAN); await older(up, 30); const id = await set(40, 20, PLAN), r = await undo(id); expect(r.body).toMatchObject({ ok: false, reversed: 0, reason: expect.stringMatching(/budget-move limit/) }); expect((await row(id)).rolledBackAt).toBeNull()
  })
})
describe('🔴 several budgets of one campaign in one press', () => {
  const press = async (from: number, ...steps: number[]) => { const ids: string[] = []; let was = from; for (const to of steps) { ids.push(await set(was, to)); was = to } await inside(() => db().advertisingActionLog.updateMany({ where: { id: { in: ids } }, data: { executionId: 'one-press' } })); shop.budgets = []; return ids }
  it.each([[10, 20, 40, 9], [40, 25, 22], [10, 15, 20]])('%s → %s … goes back to the first one with one write, whatever stood between', async (from, ...steps) => {
    const ids = await press(from, ...steps); expect(await undo(ids[0]!)).toMatchObject({ status: 200, body: { ok: true, reversed: steps.length } }); await drain()
    expect([shop.budgets, await budget(), (await Promise.all(ids.map(row))).every((r) => !!r.rolledBackAt)]).toEqual([[from], from, true])
  })
  it('🔴 the first one still waited when the second one came: back to the budget from before the press, not to the one in its middle', async () => {
    await inside(() => updateCampaignWithSync({ campaignId: 'c', patch: { dailyBudget: 40 }, actor: 'user:kim', manual: true, confirmOwnLimits: true, changeSetId: 'one-press' } as never)); const two = await inside(() => updateCampaignWithSync({ campaignId: 'c', patch: { dailyBudget: 30 }, actor: 'user:kim', manual: true, applyImmediately: true, confirmOwnLimits: true, changeSetId: 'one-press' } as never)); await drain(); expect(shop.budgets).toEqual([30])
    const before = (await inside(() => db().advertisingActionLog.findFirstOrThrow({ where: { executionId: 'one-press' }, orderBy: { createdAt: 'asc' } }))).payloadBefore as { dailyBudget: number | string }; expect((await undo(two.actionLogId!)).body).toMatchObject({ ok: true, reversed: 2 }); await drain(); expect(await budget()).toBe(Number(before.dailyBudget))
  })
  // Each 5th mix; `EVERY_MIX` runs all 120 of them.
  it('🔴 mixes of up to four that arrived, waited or were refused: the budget from before the press, or all of it stays and the answer says what stands', async () => {
    const wrong: string[] = [], KINDS = ['arrived', 'waits', 'refused'] as const, mixes = (n: number): Array<Array<(typeof KINDS)[number]>> => (n ? mixes(n - 1).flatMap((m) => KINDS.map((k) => [...m, k])) : [[]]); world.gate = () => OPEN
    const put = async (to: number, press?: string) => { const r = await inside(() => updateCampaignWithSync({ campaignId: 'c', patch: { dailyBudget: to }, actor: 'user:kim', manual: true, applyImmediately: true, ...(press ? { changeSetId: press } : {}) } as never)); expect(r.error).toBeNull() }
    const old = await budget(); for (const mix of [1, 2, 3, 4].flatMap(mixes).filter((_, i) => process.env.EVERY_MIX || i % 5 === 0)) {
      for (const [i, kind] of mix.entries()) { if (kind === 'refused') shop.refuses = 'HTTP 400 INVALID_ARGUMENT: budget not allowed'; await put([40, 30, 45, 35][i]!, 'mix'); if (kind !== 'waits') await drain(); shop.refuses = null }
      await drain(); const stands = await budget(), last = await inside(() => db().advertisingActionLog.findFirstOrThrow({ where: { executionId: 'mix' }, orderBy: { createdAt: 'desc' } })), { body } = await undo(last.id); await drain(); const end = await budget()
      if (!(end === old && (body.reversed > 0 || stands === old)) && !(body.reversed === 0 && end === stands && body.reason)) wrong.push(`${mix.join(', ')}: it stood at ${stands}, ended at ${end}; ${JSON.stringify(body).slice(0, 200)}`)
      await inside(() => db().advertisingActionLog.updateMany({ where: { executionId: 'mix' }, data: { executionId: null } })); if (end !== old) { await put(old); await drain() }
    }
    expect(wrong).toEqual([])
  }, 600_000)
  it('refused as it leaves: none of them is marked, and it can be pressed again', async () => {
    const ids = await press(10, 12, 13); await undo(ids[0]!); world.gate = () => denied('spend_ceiling'); await drain(); expect([await budget(), (await Promise.all(ids.map(row))).map((r) => r.rolledBackAt)]).toEqual([13, [null, null]])
    world.gate = () => OPEN; await undo(ids[0]!); await drain(); expect([await budget(), shop.budgets]).toEqual([10, [10]])
  })
  it('the first one is too far for one day: the limit is the reason, not "Changed since"', async () => {
    const ids = await press(10, 20, 30); for (const id of ids) await older(id, 23.5); await inside(() => db().advertisingActionLog.updateMany({ data: { createdAt: new Date(new Date().setUTCHours(0, 0, 0, 0) - 60_000) } }))
    expect((await undo(ids[0]!)).body).toMatchObject({ ok: false, reversed: 0, reason: expect.stringMatching(/budget-move limit/) }); expect(await budget()).toBe(30)
  })
})
describe('🔴 one keyword changed twice in one press, and a stop holds its bid low somewhere between', () => {
  const RANK = 'automation:rank-defend-plan1' as const
  /** The normal bid: what stands now, or what comes back when the stop ends. And what Amazon has when the stop is over. */
  const normal = () => inside(async () => { const t = await db().adTarget.findUniqueOrThrow({ where: { id: 't1' } }); return t.suppressedFromBidCents ?? t.bidCents })
  const steps = {
    set: (to: number) => async () => { const r = await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: to }, actor: 'user:kim', manual: true, askGate: true, applyImmediately: true, changeSetId: 'one-press' } as never)); expect(r.error).toBeNull(); await drain() },
    stop: async () => { const { suppressCampaignBids } = await import('./ads-bid-suppression.service.js'); await inside(() => suppressCampaignBids('c', { actor: RANK, reason: 'night' })); await drain() },
    end: async () => { const { restoreCampaignBids } = await import('./ads-bid-suppression.service.js'); await inside(() => restoreCampaignBids('c', { actor: RANK, reason: 'day' })); await drain(); await drain() },
  }
  const { set: to, stop, end } = steps
  it.each([
    ['both before the stop, taken back while it holds', [to(45), to(50), stop]],
    ['one before the stop and one while it holds', [to(45), stop, to(50)]],
    ['both while it holds', [stop, to(45), to(50)]],
    ['both before the stop, taken back after its end', [to(45), to(50), stop, end]],
    ['one before, one while it holds, taken back after its end', [to(45), stop, to(50), end]],
    ['no stop at all', [to(45), to(50)]],
    ['one while it holds, one after its end', [stop, to(45), end, to(50)]],
    ['one while it holds, one after its end, and the next stop', [stop, to(45), end, to(50), stop]],
  ] as const)('%s: all of it goes back, or nothing', async (_name, does) => {
    world.gate = () => OPEN; for (const step of does) await step(); const was = await normal(); expect(was).toBe(50)
    const any = await inside(() => db().advertisingActionLog.findFirstOrThrow({ where: { executionId: 'one-press' } })), r = await undo(any.id); await drain()
    const now = await normal(), left = await inside(() => db().advertisingActionLog.count({ where: { executionId: 'one-press', rolledBackAt: null } }))
    // Never 45, the bid between; and what the answer says is what stands.
    expect([35, 50], r.body.reason).toContain(now); expect([r.body.reversed, left], r.body.reason).toEqual(now === 35 ? [2, 0] : [0, 2])
    await end(); expect(world.amazon.get('X-t1')).toBe(now)
  })
})
describe('🔴 one step takes back only what its own lines changed', () => {
  type Patch = { bidCents?: number; status?: 'ENABLED' | 'PAUSED' }
  /** `press`: a line of the press of Kim; else somebody else, on their own. */
  const word = async (patch: Patch, press = true) => { const r = await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch, actor: press ? 'user:kim' : 'user:lee', manual: true, applyImmediately: true, ...(press ? { changeSetId: 'one-press' } : {}) } as never)); expect(r.error).toBeNull(); await drain(); return r.actionLogId! }
  const keyword = () => inside(async () => { const t = await db().adTarget.findUniqueOrThrow({ where: { id: 't1' } }); return [t.bidCents, t.status] })
  beforeEach(() => { world.gate = () => OPEN })
  it('a campaign that somebody pauses between two budgets of one press stays paused', async () => {
    const one = await set(10, 12); await inside(() => updateCampaignWithSync({ campaignId: 'c', patch: { status: 'PAUSED' }, actor: 'user:lee', manual: true, applyImmediately: true } as never)); await drain(); const two = await set(12, 14)
    await inside(() => db().advertisingActionLog.updateMany({ where: { id: { in: [one, two] } }, data: { executionId: 'one-press' } })); expect((await undo(two)).body).toMatchObject({ ok: true, reversed: 2 }); await drain()
    expect([await budget(), (await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } }))).status]).toEqual([10, 'PAUSED'])
  })
  it('a keyword that somebody pauses between two bids of one press stays paused', async () => {
    await word({ bidCents: 45 }); await word({ status: 'PAUSED' }, false); const id = await word({ bidCents: 55 }); expect((await undo(id)).body).toMatchObject({ ok: true, reversed: 2 }); await drain(); expect(await keyword()).toEqual([35, 'PAUSED'])
  })
  it('the pause is a line of the same press: all three go back, and the answer says three', async () => {
    await word({ bidCents: 45 }); await word({ status: 'PAUSED' }); const id = await word({ bidCents: 55 }); expect((await undo(id)).body).toMatchObject({ ok: true, reversed: 3 }); await drain(); expect(await keyword()).toEqual([35, 'ENABLED'])
  })
  it('a line of a bid AND a state, then the state, then the bid: line by line, all of it', async () => {
    await word({ bidCents: 45, status: 'PAUSED' }); await word({ status: 'ENABLED' }); const id = await word({ bidCents: 55 }); expect((await undo(id)).body).toMatchObject({ ok: true, reversed: 3 }); await drain(); expect(await keyword()).toEqual([35, 'ENABLED'])
  })
})
describe('what the worker would refuse', () => {
  it('🔴 a budget of yesterday, too far for one day: refused at the press, nothing is written, and the change stands as it was', async () => {
    const id = await set(10, 20); await older(id, 30); const queued = await inside(() => db().outboundSyncQueue.count())
    const r = await undo(id); expect(r).toMatchObject({ status: 409, body: { ok: false, reversed: 0, reason: expect.stringMatching(/budget-move limit/) } })
    expect([await budget(), (await row(id)).rolledBackAt, await inside(() => db().outboundSyncQueue.count())]).toEqual([20, null, queued])
  })
  it('🔴 a bid past the most in one change: the same', async () => {
    const r = await inside(() => updateAdTargetWithSync({ adTargetId: 't2', patch: { bidCents: 20 }, actor: 'user:kim', manual: true, applyImmediately: true } as never)); await drain()
    world.gate = (ask: GateAsk) => (ask.intendedValueCents === 60 ? denied('value_cap') : OPEN); expect((await undo(r.actionLogId!)).body).toMatchObject({ ok: false, reversed: 0, reason: expect.stringContaining('value_cap') }); expect((await row(r.actionLogId!)).rolledBackAt).toBeNull()
  })
})
describe('🔴 a way back that did not arrive after all', () => {
  const stands = async (id: string, at: number) => { expect([await budget(), (await row(id)).rolledBackAt]).toEqual([at, null]); expect((await row(id)).rollbackReason).toMatch(/^Not taken back: /); expect(await line(id)).toMatchObject({ undoable: true, reason: expect.stringMatching(/Not taken back: /) }) }
  it('the gate refuses it when it leaves: the mark goes, the log says it, and it can be pressed again', async () => {
    const id = await set(10, 13); expect((await undo(id)).body.reversed).toBe(1); world.gate = () => denied('spend_ceiling'); await drain(); await stands(id, 13)
    world.gate = () => OPEN; expect((await undo(id)).body.reversed).toBe(1); await drain(); expect([await budget(), !!(await row(id)).rolledBackAt, shop.budgets]).toEqual([10, true, [13, 10]])
  })
  it('Amazon refuses it for good', async () => { const id = await set(10, 13); await undo(id); shop.refuses = 'HTTP 400 INVALID_ARGUMENT: budget not allowed'; await drain(); expect((await row(id)).rolledBackAt).toBeNull(); expect((await row(id)).rollbackReason).toMatch(/^Not taken back: /) })
  it('Amazon is busy until the tries are over: nothing sends a budget again, so it ends, and can be pressed again', async () => {
    const id = await set(10, 13); await undo(id); shop.refuses = 'HTTP 503 busy'; for (let i = 0; i < 6; i++) await drain(); await stands(id, 13)
    shop.refuses = null; expect((await undo(id)).body.reversed).toBe(1); await drain(); expect([await budget(), shop.budgets]).toEqual([10, [13, 10]])
  })
  it('a bid in the same case is sent again by the sweep: it stays on its way', async () => {
    const r = await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 45 }, actor: 'user:kim', manual: true, applyImmediately: true } as never)); await drain(); const id = r.actionLogId!; await undo(id); world.fail = 'HTTP 503 busy'; for (let i = 0; i < 6; i++) await drain(); world.fail = null
    expect((await row(id)).rolledBackAt).not.toBeNull(); await inside(async () => { await (await import('./ads-write-reconcile.service.js')).reconcileFailedAmazonWrites() }); await drain(); expect(world.amazon.get('X-t1')).toBe(35)
  })
  it('it waited more than a day and never left: Nexus has the newer budget again, as Amazon', async () => {
    const id = await set(10, 13); await undo(id); await inside(async () => { await db().outboundSyncQueue.updateMany({ where: { syncStatus: 'PENDING' }, data: { createdAt: new Date(Date.now() - 30 * 3_600_000) } }); await (await import('../../workers/ads-sync.worker.js')).expireStalePendingAdWrites() }); await stands(id, 13); expect((await undo(id)).body.reversed).toBe(1)
  })
  it('it is refused before the mark is there', async () => {
    const id = await set(10, 13)
    // The first read of the mark's own row waits until the worker is through. Only the worker asks for a write that stands in the queue.
    world.gate = (ask) => ((ask as { queueId?: string | null }).queueId ? denied('spend_ceiling') : OPEN); meanwhile('advertisingActionLog.update', 1, drain, true); await undo(id); await stands(id, 13)
  })
  it('a bid too', async () => {
    const r = await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 45 }, actor: 'user:kim', manual: true, applyImmediately: true } as never)); await drain(); const id = r.actionLogId!
    expect((await undo(id)).body.reversed).toBe(1); world.gate = () => denied('spend_ceiling'); await drain(); expect([(await row(id)).rolledBackAt, (await inside(() => db().adTarget.findUniqueOrThrow({ where: { id: 't1' } }))).bidCents]).toEqual([null, 45])
  })
  it('an engine\'s own undo is left as it was', async () => {
    const { reverseJudgedWrite } = await import('./rollback.service.js'), id = await set(10, 13, { actor: 'automation:rule-x', manual: false }); await inside(() => reverseJudgedWrite({ actionLogId: id, actor: 'automation:auto-undo' as never, reason: 'test' })); world.gate = () => denied('spend_ceiling'); await drain(); expect((await row(id)).rolledBackAt).not.toBeNull()
  })
})
