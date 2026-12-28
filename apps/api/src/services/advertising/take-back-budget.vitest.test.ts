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
  it('refused as it leaves: none of them is marked, and it can be pressed again', async () => {
    const ids = await press(10, 12, 13); await undo(ids[0]!); world.gate = () => denied('spend_ceiling'); await drain(); expect([await budget(), (await Promise.all(ids.map(row))).map((r) => r.rolledBackAt)]).toEqual([13, [null, null]])
    world.gate = () => OPEN; await undo(ids[0]!); await drain(); expect([await budget(), shop.budgets]).toEqual([10, [10]])
  })
  it('the first one is too far for one day: the limit is the reason, not "Changed since"', async () => {
    const ids = await press(10, 20, 30); for (const id of ids) await older(id, 23.5); await inside(() => db().advertisingActionLog.updateMany({ data: { createdAt: new Date(new Date().setUTCHours(0, 0, 0, 0) - 60_000) } }))
    expect((await undo(ids[0]!)).body).toMatchObject({ ok: false, reversed: 0, reason: expect.stringMatching(/budget-move limit/) }); expect(await budget()).toBe(30)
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
