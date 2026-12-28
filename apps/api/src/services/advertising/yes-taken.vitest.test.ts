/**
 * One question, one answer, and only the one the person saw: a yes through the real route, the real rules' handlers, the queue and the
 * ads worker, on PGlite with the production schema. Amazon is a map of bids. Made-up names and amounts.
 */
import cookie from '@fastify/cookie'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, closeWorld, db, dbMock, gateMock, inside, meanwhile, OPEN, denied, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P', region: 'EU' }) }))
vi.mock('./ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))

type Json = Record<string, any>
const RULE = 'c0123456789abcdefghijklmn'
let app: FastifyInstance, me = 'u-1', rights: string[] | null = null, n = 0
const call = async (method: 'GET' | 'POST', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/advertising${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as Json } }
const yes = async (ops: Json[], window = true) => (await call('POST', '/suggestions/bulk', { ops: ops.map((o) => ({ kind: 'apply', ...o })), ...(window ? { stopWindow: 'person', pressId: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` } : {}) })).body
const bidOf = async (id = 't1') => inside(async () => (await db().adTarget.findUniqueOrThrow({ where: { id } })).bidCents), budget = async () => inside(async () => Number((await db().campaign.findUniqueOrThrow({ where: { id: 'c' } })).dailyBudget))
const state = async (id = 'q1') => inside(async () => { const r = await db().adsRuleSuggestion.findUniqueOrThrow({ where: { id } }); return { status: r.status, result: r.appliedResult as Json | null } })
const lines = () => inside(() => db().outboundSyncQueue.count({ where: { syncStatus: 'PENDING' } }))
/** A look of the rule: its dry run, and the same upsert as ads-suggestions.service.ts. */
async function look(id: string, action: Json, entityType = 'AD_TARGET', entityId = 't1') {
  const { ACTION_HANDLERS } = await import('../automation-rule.service.js')
  await inside(async () => {
    const r = await (ACTION_HANDLERS[action.type] as any)(action, {}, { dryRun: true, ruleId: RULE }), proposedAction = { ...action, ...(r.output ?? {}) }
    await db().adsRuleSuggestion.upsert({ where: { id }, create: { id, ruleId: RULE, ruleName: 'Test rule', marketplace: 'IT', entityType, entityId, entityName: entityId, proposedAction, proposedKey: id, status: 'pending' }, update: { proposedAction, lastSeenAt: new Date() } })
  })
}
const raise = { type: 'bid_apply', op: 'incPct', value: 20, adTargetId: 't1' }, more = { type: 'budget_apply', op: 'incPct', value: 20, campaignId: 'c' }, top = { type: 'placement_apply', op: 'incAbs', value: 20, campaignId: 'c', placement: 'PLACEMENT_TOP' }
/** What a page of today draws, and sends back with its yes. */
const page = async () => new Map<string, Json>((await call('GET', '/suggestions?status=pending')).body.items.map((i: Json) => [i.id, i]))
const seen = async (id: string): Promise<Json> => {
  const i = (await page()).get(id)!, a = i.proposedAction.type as string
  const [now, next] = a === 'budget_apply' ? [i.current.dailyBudgetEur * 100, i.suggested.budgetEur * 100] : a === 'placement_apply' ? [i.current.placementPct, i.suggested.placementPct] : [i.current.bidCents, i.suggested.bidCents]
  return { id, shown: { now, next, stamp: i.stamp } }
}
const setBid = (bidCents: number) => inside(() => db().adTarget.update({ where: { id: 't1' }, data: { bidCents } })), setBudget = (dailyBudget: number) => inside(() => db().campaign.update({ where: { id: 'c' }, data: { dailyBudget } }))

beforeAll(async () => {
  await openWorld()
  app = Fastify(); await app.register(cookie)
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: me }, __rbacResolved: rights ? { isOwner: false, permissions: new Set(rights) } : { isOwner: true, permissions: new Set() } }); done() })
  app.addHook('preHandler', (_request, _reply, done) => { void inside(async () => done()) })
  await app.register((await import('../../routes/advertising.routes.js')).default, { prefix: '/api' })
  await app.ready()
  await import('./automation-action-handlers.js')
}, 240_000)
afterAll(async () => { await app?.close(); await closeWorld() }, 30_000)
beforeEach(async () => {
  await resetWorld(); world.gate = () => OPEN; me = 'u-1'; rights = null
  await inside(async () => { await db().adsRuleSuggestion.deleteMany({}); await db().automationRule.create({ data: { id: RULE, name: 'Test rule', domain: 'advertising', trigger: 'SCHEDULE', enabled: true, dryRun: true, autonomyLevel: 'PROPOSE', conditions: [], actions: [] } as never }) })
})

describe('a yes sends what the page showed', () => {
  it('🔴 S1: the values moved and the rule looked again: neither is sent, both wait, and the answer has the new numbers', async () => {
    await look('q1', raise); await look('b1', more, 'CAMPAIGN', 'c')
    const saw = [await seen('q1'), await seen('b1')]
    expect(saw.map((s) => [s.shown.now, s.shown.next])).toEqual([[35, 42], [2000, 2400]])
    await setBid(150); await setBudget(90); await look('q1', raise); await look('b1', more, 'CAMPAIGN', 'c')
    const { results } = await yes(saw)
    expect(results.map((r: Json) => [r.ok, r.changed.unit, r.changed.now, r.changed.next])).toEqual([[false, 'bid', 150, 180], [false, 'budget', 9000, 10800]])
    expect(results[0].error).toBe('The bid is €1.50 now, so this yes would send €1.80. Nothing was sent. Look again.')
    expect([await bidOf(), await budget(), (await state()).status, (await state('b1')).status, await lines()]).toEqual([150, 90, 'pending', 'pending', 0])
    // They look again, with the numbers of the answer: now it goes.
    const again = await yes(results.map((r: Json) => ({ id: r.id, shown: r.changed })))
    expect([again.results.map((r: Json) => r.ok), await bidOf(), await budget()]).toEqual([[true, true], 180, 108])
  })
  it('🔴 S2: only the bid moved, without a new look', async () => {
    await look('q1', raise); const saw = await seen('q1'); await setBid(150)
    expect((await yes([saw])).results[0]).toMatchObject({ ok: false, changed: { now: 150, next: 180 } })
    expect(await bidOf()).toBe(150)
  })
  it('a place in percent; and the start bid of an ad group', async () => {
    await look('p1', top, 'CAMPAIGN', 'c'); const saw = await seen('p1')
    expect([saw.shown.now, saw.shown.next]).toEqual([0, 20])
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { placementBidding: [{ placement: 'PLACEMENT_TOP', percentage: 50 }] } } }))
    expect((await yes([saw])).results[0]).toMatchObject({ ok: false, changed: { unit: 'place', now: 50, next: 70 } })
    expect((await yes([{ id: 'p1', shown: { now: 50, next: 70 } }])).results[0].ok).toBe(true)
  })
  it('🔴 somebody writes between the look and the write: the write itself says no', async () => {
    await look('q1', raise); const saw = await seen('q1')
    // The third read of the bid in a yes is the one of the write.
    meanwhile('adTarget.findUnique', 2, () => inside(() => db().$executeRawUnsafe(`UPDATE "AdTarget" SET "bidCents" = 90 WHERE id = 't1'`)))
    expect((await yes([saw])).results[0]).toMatchObject({ ok: false, changed: { now: 90, next: 108 } })
    expect([await bidOf(), (await state()).status]).toEqual([90, 'pending'])
  })
  it('of three, one changed: the two go, the one stays open', async () => {
    await look('q1', raise); await look('q2', { ...raise, adTargetId: 't2' }, 'AD_TARGET', 't2'); await look('b1', more, 'CAMPAIGN', 'c')
    const saw = [await seen('q1'), await seen('q2'), await seen('b1')]; await setBid(150)
    expect((await yes(saw)).results.map((r: Json) => r.ok)).toEqual([false, true, true])
    expect([await bidOf(), await bidOf('t2'), await budget()]).toEqual([150, 72, 24])
  })
  it('an own number: sent as typed, but only from the value they saw', async () => {
    await look('q1', raise); await setBid(150)
    const no = (await yes([{ id: 'q1', resultBidCents: 55, shown: { now: 35, next: 42 } }])).results[0]
    expect(no).toMatchObject({ ok: false, changed: { now: 150 } }); expect(await bidOf()).toBe(150)
    // They look again, with the numbers of the answer: their own number goes, once.
    expect([(await yes([{ id: 'q1', resultBidCents: 55, shown: no.changed }])).results[0].ok, await bidOf()]).toEqual([true, 55])
  })
  it('🔴 an own number: the answer says what the RULE asks now, never their number as if the rule asked for it', async () => {
    await look('q1', raise); await look('b1', more, 'CAMPAIGN', 'c'); await look('p1', top, 'CAMPAIGN', 'c'); await setBid(150); await setBudget(90)
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { placementBidding: [{ placement: 'PLACEMENT_TOP', percentage: 50 }] } } }))
    const { results } = await yes([{ id: 'q1', resultBidCents: 30, shown: { now: 35, next: 42 } }, { id: 'b1', resultBudgetEur: 21, shown: { now: 2000, next: 2400 } }, { id: 'p1', resultPlacementPct: 10, shown: { now: 0, next: 20 } }])
    expect(results.map((r: Json) => [r.ok, r.changed.unit, r.changed.now, r.changed.next])).toEqual([[false, 'bid', 150, 180], [false, 'budget', 9000, 10800], [false, 'place', 50, 70]])
    expect(results[0].error).toBe('The bid is €1.50 now, not what you saw. Nothing was sent. Look again.')
  })
  it('a page that was open before this says nothing about it, and is judged as before', async () => { await look('q1', raise); expect([(await yes([{ id: 'q1' }])).results[0].ok, await bidOf()]).toEqual([true, 42]) })
  it('🔴 without the right to see money: no amount in the stamp, and none in the answer', async () => {
    await look('q1', raise); vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); rights = ['ads.view', 'ads.campaigns.manage']
    try {
      const i = (await page()).get('q1')!
      expect([i.stamp.slice(0, 2), i.current?.bidCents ?? null]).toEqual(['n.', null])
      await setBid(150)
      const r = (await yes([{ id: 'q1', shown: { now: 1, next: 2, stamp: i.stamp } }])).results[0]
      expect([r.ok, r.changed.now, r.changed.next, r.error]).toEqual([false, null, null, 'It changed since you looked. Nothing was sent. Look again.'])
    } finally { vi.unstubAllEnvs() }
  })
})

describe('one question gets one answer', () => {
  it('🔴 T1: two people, some milliseconds apart: one yes, one step', async () => {
    for (let k = 0; k < 12; k++) {
      await inside(async () => { await db().adsRuleSuggestion.deleteMany({}); await db().outboundSyncQueue.deleteMany({}) }); await setBid(35); await setBudget(20)
      await look('q1', raise); await look('b1', more, 'CAMPAIGN', 'c')
      const wait = (ms: number) => new Promise((d) => setTimeout(d, ms)), r = await Promise.all([yes([{ id: 'q1' }, { id: 'b1' }]), wait(k * 4).then(() => yes([{ id: 'q1' }, { id: 'b1' }]))])
      expect([r.flatMap((x) => x.results).filter((x: Json) => x.id === 'q1' && x.ok).length, await bidOf(), await budget()], `round ${k}`).toEqual([1, 42, 24])
    }
  }, 120_000)
  it('the second one hears who was first', async () => { await look('q1', raise); await yes([{ id: 'q1' }]); me = 'u-2'; expect((await yes([{ id: 'q1' }])).results[0].error).toMatch(/^already applied by /) })
  it('🔴 a yes and a no at the same moment: one of them, and the bid says the same', async () => {
    for (let k = 0; k < 8; k++) {
      await inside(async () => { await db().adsRuleSuggestion.deleteMany({}); await db().outboundSyncQueue.deleteMany({}) }); await setBid(35); await look('q1', raise)
      const [a, b] = await Promise.all([yes([{ id: 'q1' }]), new Promise((d) => setTimeout(d, k * 5)).then(() => call('POST', '/suggestions/q1/dismiss'))]), said = (await state()).status
      expect([a.results[0].ok, b.body.ok === true, said, await bidOf()], `round ${k}`).toEqual(said === 'applied' ? [true, false, 'applied', 42] : [false, true, 'dismissed', 35])
    }
  }, 120_000)
  it('a refusal gives the question back as it was; so does a fall before anything was saved', async () => {
    await look('q1', raise); world.gate = () => denied('automation_halted')
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { bidsSuppressedAt: new Date() } }))
    expect([(await yes([{ id: 'q1' }])).results[0].ok, await state()]).toEqual([false, { status: 'pending', result: null }])
    await inside(() => db().campaign.update({ where: { id: 'c' }, data: { bidsSuppressedAt: null } })); world.gate = () => OPEN; world.endsAt = 'adTarget.findUnique'
    expect([(await yes([{ id: 'q1' }])).results[0].ok, (await state()).status, await bidOf()]).toEqual([false, 'pending', 35])
    expect((await yes([{ id: 'q1' }])).results[0].ok).toBe(true)
  })
})

describe('the process ends in the middle', () => {
  const later = () => new Date(Date.now() + 4 * 60_000), taken = async () => import('./yes-taken.js')
  it('🔴 after it was taken, before anything was written: it waits again, and says to look first', async () => {
    const { takeSuggestion, settleLeftCards } = await taken()
    await look('q1', raise); expect(await inside(() => takeSuggestion('q1', 'operator', null))).not.toBeNull()
    expect([await inside(() => settleLeftCards()), (await state()).status]).toEqual([{ back: 0, done: 0 }, 'applied'])
    expect([await inside(() => settleLeftCards(later())), (await state()).status, (await state()).result?.error]).toEqual([{ back: 1, done: 0 }, 'pending', expect.stringMatching(/Look at the value first/)])
    expect((await yes([{ id: 'q1' }])).results[0].ok).toBe(true)
  })
  it('🔴 after the bid was saved, before it was marked: it was answered, and never asks a second step', async () => {
    const { takeSuggestion, withCard, settleLeftCards } = await taken(), { updateAdTargetWithSync } = await import('./ads-mutation.service.js')
    await look('q1', raise)
    await inside(async () => { const card = await takeSuggestion('q1', 'operator', null); await withCard(card!, () => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 42 }, actor: `automation:${RULE}` as never })) })
    expect([await inside(() => settleLeftCards(later())), (await state()).status, (await state()).result?.queued?.length, await bidOf()]).toEqual([{ back: 0, done: 1 }, 'applied', 1, 42])
  })
  it('🔴 a slow one whose question was given back writes nothing any more', async () => {
    const { takeSuggestion, withCard, settleLeftCards, CARD_GONE } = await taken(), { updateAdTargetWithSync } = await import('./ads-mutation.service.js')
    await look('q1', raise)
    const out = await inside(async () => { const card = await takeSuggestion('q1', 'operator', null); await settleLeftCards(later()); return withCard(card!, () => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 42 }, actor: `automation:${RULE}` as never })) })
    expect([out.ok, out.error, await bidOf(), await lines(), (await state()).status]).toEqual([false, CARD_GONE, 35, 0, 'pending'])
  })
  it('🔴 a place that went at once, without the 20 seconds: it was answered, and no second yes adds its step again', async () => {
    const { takeSuggestion, withCard, settleLeftCards } = await taken(), { updatePlacementBidding } = await import('./ads-create.service.js'), place = () => updatePlacementBidding({ campaignId: 'c', adjustments: [{ placement: 'PLACEMENT_TOP', percentage: 20 }], partial: true, actor: `automation:${RULE}` as never, reason: 'x' })
    await look('p1', top, 'CAMPAIGN', 'c')
    const out = await inside(async () => { const card = await takeSuggestion('p1', 'operator', null); return withCard(card!, place) })
    const held = async () => inside(async () => ((await db().campaign.findUniqueOrThrow({ where: { id: 'c' } })).dynamicBidding as Json).placementBidding)
    expect([out.ok, await held()]).toEqual([true, [{ placement: 'PLACEMENT_TOP', percentage: 20 }]])
    expect([await inside(() => settleLeftCards(later())), (await state('p1')).status, (await yes([{ id: 'p1' }], false)).results[0].ok]).toEqual([{ back: 0, done: 1 }, 'applied', false])
  })
  it('🔴 a slow one whose question went back sends no place any more', async () => {
    const { takeSuggestion, withCard, settleLeftCards, CARD_GONE } = await taken(), { updatePlacementBidding } = await import('./ads-create.service.js')
    await look('p1', top, 'CAMPAIGN', 'c'); const before = world.sentLanes.length
    const out = await inside(async () => { const card = await takeSuggestion('p1', 'operator', null); await settleLeftCards(later()); return withCard(card!, () => updatePlacementBidding({ campaignId: 'c', adjustments: [{ placement: 'PLACEMENT_TOP', percentage: 20 }], partial: true, actor: `automation:${RULE}` as never, reason: 'x' })) })
    expect([out.ok, out.reason, world.sentLanes.length - before, (await state('p1')).status]).toEqual([false, CARD_GONE, 0, 'pending'])
  })
  it('an answered question, and one a person said no to, are left alone', async () => {
    const { settleLeftCards } = await taken(); await look('q1', raise); await yes([{ id: 'q1' }]); await look('q2', { ...raise, adTargetId: 't2' }, 'AD_TARGET', 't2'); await call('POST', '/suggestions/q2/dismiss')
    expect([await inside(() => settleLeftCards(later())), (await state()).status, (await state('q2')).status]).toEqual([{ back: 0, done: 0 }, 'applied', 'dismissed'])
  })
  it('stopped in time, the question waits again, once', async () => {
    await look('q1', raise); const r = await yes([await seen('q1')]); expect((await call('POST', '/mutations/stop', { pressId: r.pressId })).body.ok).toBe(true)
    expect([(await state()).status, await bidOf()]).toEqual(['pending', 35])
  })
})
