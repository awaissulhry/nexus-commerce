/**
 * Many changes of the Ad Manager as one press: budgets and places of several campaigns leave together, one stop takes all of them
 * back or none, and every change is still judged by its own route. The real routes, services, queue rows and worker on PGlite;
 * Amazon is a map (test-support/low-bid-world.ts). Every name is made up.
 */
import cookie from '@fastify/cookie'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, closeWorld, db, dbMock, gateMock, inside, OPEN, denied, openWorld, queueMock, resetWorld, world } from '../test-support/low-bid-world.js'

vi.mock('../db.js', () => dbMock())
vi.mock('../lib/queue.js', () => queueMock())
vi.mock('../services/advertising/ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('../services/advertising/ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('../services/advertising/ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('../services/advertising/ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P', region: 'EU' }) }))
vi.mock('../services/advertising/ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), isAutomationHalted: async () => false }))

const { drainAdsSyncOnce } = await import('../workers/ads-sync.worker.js')
type Json = Record<string, any>
const A = '/api/advertising', TOP = 'PLACEMENT_TOP', start = Date.now(), at = (seconds: number) => vi.setSystemTime(start + seconds * 1000)
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let app: FastifyInstance, heard: Array<{ url: string; cookie?: string; business?: unknown; ip: string }> = []
const send = async (url: string, payload: object, headers: Record<string, string> = {}) => { const r = await app.inject({ method: 'POST', url: `${A}${url}`, payload, headers }); return { status: r.statusCode, body: r.json() as Json } }
const stop = (pressId: string) => send('/mutations/stop', { pressId })
const budget = (id: string, dailyBudget: number, expectedDailyBudget = 20) => ({ method: 'PATCH', path: `${A}/campaigns/${id}`, body: { dailyBudget, expectedDailyBudget, stopWindow: 'person', reason: 'Ad Manager' } })
const places = (id: string, percentage: number) => ({ method: 'PATCH', path: `${A}/campaigns/${id}/placements`, body: { partial: true, adjustments: [{ placement: TOP, percentage }], stopWindow: 'person', reason: 'Ad Manager' } })
const press = (n: number, requests: object[], more: object = {}) => send('/press', { stopWindow: 'person', pressId: uuid(n), requests, ...more })
const budgets = async () => Object.fromEntries((await inside(() => db().campaign.findMany({ select: { id: true, dailyBudget: true } }))).map((c) => [c.id, Number(c.dailyBudget)]))
const queue = () => inside(() => db().outboundSyncQueue.findMany({ select: { syncStatus: true, holdUntil: true } }))
const drain = () => inside(() => drainAdsSyncOnce(500))

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
beforeAll(async () => {
  await openWorld()
  app = Fastify(); await app.register(cookie)
  app.addHook('preHandler', (request, _reply, done) => { heard.push({ url: request.url, cookie: request.headers.cookie, business: request.headers['x-nexus-workspace-id'], ip: request.ip }); Object.assign(request, { authUser: { id: 'u-1' }, __rbacResolved: { isOwner: true, permissions: new Set() } }); done() })
  app.addHook('preHandler', (_request, _reply, done) => { void inside(async () => done()) })
  await app.register((await import('./advertising.routes.js')).default, { prefix: '/api' })
  await app.register((await import('./advertising-press.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await closeWorld() })
beforeEach(async () => {
  await resetWorld(); world.gate = () => OPEN; heard = []
  await inside(async () => { for (const id of ['c2', 'c3']) await db().campaign.create({ data: { id, name: `Test ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: `X-${id}`, dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } as never }) })
  vi.useFakeTimers({ toFake: ['Date'] }); at(0)
})
afterEach(() => { vi.useRealTimers() })

describe('many changes, one press', () => {
  it('all of them leave at the same time; each has its own answer, in the order of the requests', async () => {
    const { status, body } = await press(1, [budget('c', 25), budget('c2', 30), places('c3', 40)])
    expect([status, body.pressId, body.answers.length]).toEqual([200, uuid(1), 3])
    expect(body.answers.map((a: Json) => [a.status, a.body.ok, a.body.stopUntil])).toEqual([[200, true, body.stopUntil], [200, true, body.stopUntil], [200, true, body.stopUntil]])
    expect(Date.parse(body.stopUntil) - start).toBe(20_000)
    expect(new Set((await queue()).map((q) => q.holdUntil?.toISOString()))).toEqual(new Set([body.stopUntil]))
    expect(await budgets()).toEqual({ c: 25, c2: 30, c3: 20 })
    at(10); await drain(); expect(world.sentLanes).toEqual([])
    at(30); await drain(); expect(world.sentLanes).toEqual([{ id: 'X-c3', lanes: [{ placement: TOP, percentage: 40 }] }])
    expect((await stop(uuid(1))).body).toMatchObject({ ok: false })
  })
  it('the change log and the queue name the signed-in person, whatever the browser says of itself', async () => {
    await send('/press', { stopWindow: 'person', pressId: uuid(9), requests: [budget('c', 25), places('c3', 40)] }, { 'x-actor-id': 'somebody-else' })
    at(30); await drain()
    expect((await inside(() => db().outboundSyncQueue.findMany({ select: { payload: true } }))).map((q) => (q.payload as Json).actor)).toEqual(['user:u-1', 'user:u-1'])
    expect(new Set((await inside(() => db().advertisingActionLog.findMany({ select: { userId: true } }))).map((l) => l.userId))).toEqual(new Set(['user:u-1']))
  })
  it('one stop takes all of them back', async () => {
    await press(2, [budget('c', 25), budget('c2', 30), places('c3', 40)])
    expect((await stop(uuid(2))).body).toMatchObject({ ok: true, count: 3 })
    expect(await budgets()).toEqual({ c: 20, c2: 20, c3: 20 })
    at(30); await drain(); expect(world.sentLanes).toEqual([])
    expect((await queue()).every((q) => q.syncStatus === 'CANCELLED')).toBe(true)
  })
  it('a line its own route refuses says why, and the others go: a budget that moved, a limit of the person, a gate that is shut', async () => {
    await inside(() => db().campaign.update({ where: { id: 'c3' }, data: { maxBudgetCents: 2200 } }))
    world.gate = (ask) => (ask.campaignId === 'c2' ? denied('campaign_allowlist') : OPEN)
    const { body } = await press(3, [budget('c', 25, 15), budget('c2', 30), budget('c', 26)])
    expect(body.answers.map((a: Json) => [a.status, a.body.ok])).toEqual([[409, false], [200, false], [200, true]])
    expect(await budgets()).toMatchObject({ c: 26, c2: 20 })
    expect((await stop(uuid(3))).body).toMatchObject({ ok: true, count: 1 })
  })
  it('a yes to questions, together with a budget: one stop, and the questions wait again', async () => {
    const rule = 'c0123456789abcdefghijklmn', asked = () => inside(async () => Object.fromEntries((await db().adsRuleSuggestion.findMany({ select: { id: true, status: true } })).map((q) => [q.id, q.status])))
    await import('../services/advertising/automation-action-handlers.js')
    await inside(async () => { await db().adsRuleSuggestion.deleteMany({}); await db().automationRule.create({ data: { id: rule, name: 'Test rule', domain: 'advertising', trigger: 'SCHEDULE', enabled: true, dryRun: false, autonomyLevel: 'PROPOSE', conditions: [], actions: [] } }); for (const [id, entityId] of [['q1', 't1'], ['q2', 't2']]) await db().adsRuleSuggestion.create({ data: { id: id!, ruleId: rule, ruleName: 'Test rule', marketplace: 'IT', entityType: 'AD_TARGET', entityId: entityId!, entityName: entityId!, proposedAction: { type: 'bid_apply', op: 'set', value: 0.5, adTargetId: entityId! }, proposedKey: id! } }) })
    const yes = { method: 'POST', path: `${A}/suggestions/bulk`, body: { ops: [{ id: 'q1', kind: 'apply' }, { id: 'q2', kind: 'apply' }] } }
    const { body } = await press(20, [yes, budget('c', 25)])
    expect(body.answers[0].body.results.map((r: Json) => [r.id, r.error ?? r.ok, r.stopUntil])).toEqual([['q1', true, body.stopUntil], ['q2', true, body.stopUntil]])
    expect(await asked()).toEqual({ q1: 'applied', q2: 'applied' })
    expect((await stop(uuid(20))).body).toMatchObject({ ok: true, count: 3 })
    expect(await asked()).toEqual({ q1: 'pending', q2: 'pending' })
    expect(await budgets()).toMatchObject({ c: 20 })
    at(30); await drain(); expect((await queue()).every((q) => q.syncStatus === 'CANCELLED')).toBe(true)
  })
  it('a stop while it is still being queued: nothing more is added and nothing stays', async () => {
    vi.useRealTimers()
    const pressed = press(4, Array.from({ length: 60 }, (_, k) => { const one = budget(['c', 'c2', 'c3'][k % 3]!, 21 + Math.floor(k / 3)); return { ...one, body: { dailyBudget: one.body.dailyBudget, stopWindow: 'person' } } }))
    for (let i = 0; i < 2_000 && (await queue()).length < 3; i++) await new Promise((done) => { setTimeout(done, 5) })
    expect((await stop(uuid(4))).body).toMatchObject({ ok: true })
    const { body } = await pressed
    expect(body).toMatchObject({ pressId: uuid(4), stopped: true, stoppedBy: 'person', stopUntil: null })
    expect(body.answers.at(-1)).toMatchObject({ status: 409, body: { ok: false, error: 'press_stopped' } })
    expect(await budgets()).toEqual({ c: 20, c2: 20, c3: 20 })
  })
  it('the same id again does nothing: it says how the first press stands', async () => {
    await press(5, [budget('c', 25)])
    expect(await press(5, [budget('c', 40, 25)])).toMatchObject({ status: 409, body: { error: 'press_id_used', press: { lines: 1, open: false } } })
    expect(await budgets()).toMatchObject({ c: 25 })
  })
})

describe('what goes on to a route', () => {
  it('the person\'s own session and business go with every change', async () => {
    await send('/press', { stopWindow: 'person', requests: [budget('c', 25)] }, { cookie: 'sid=abc', 'x-nexus-workspace-id': 'business-1' })
    expect(heard.map((h) => [h.url, h.cookie, h.business])).toEqual([[`${A}/press`, 'sid=abc', 'business-1'], [`${A}/campaigns/c`, 'sid=abc', 'business-1']])
  })
  it('only a change that can wait, on a route that is named; nothing of a press with another one is done', async () => {
    const bad = [
      { method: 'POST', path: `${A}/campaigns/live-writes/bulk`, body: {} }, { method: 'PATCH', path: `${A}/campaigns/c/automation`, body: {} }, { method: 'PATCH', path: '/api/products/bulk', body: {} }, { method: 'POST', path: `${A}/press`, body: {} },
      { method: 'PATCH', path: `${A}/campaigns/../../products/1`, body: {} }, { method: 'PATCH', path: `${A}/campaigns/c?x=1`, body: {} }, { method: 'PATCH', path: `${A}/campaigns/c`, body: { status: 'PAUSED', applyImmediately: true } },
    ]
    for (const [i, one] of bad.entries()) expect(await press(10 + i, [budget('c', 25), one]), one.path).toMatchObject({ status: 400, body: { error: 'press_invalid' } })
    expect((await send('/press', { requests: [budget('c', 25)] })).status).toBe(400)
    expect([await budgets(), await queue()]).toEqual([{ c: 20, c2: 20, c3: 20 }, []])
  })
})
