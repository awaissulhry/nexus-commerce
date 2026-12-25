/**
 * A press of a person that is still being queued: a stop by its id holds the lines that are not there yet and takes back those
 * that are, also when the page never heard the answer (it names the press itself); and a press whose process ended in the middle
 * is not sent half. The real routes, services, queue rows and worker on PGlite; Amazon is a map (test-support/low-bid-world.ts).
 * Every name is made up.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { amazonMock, closeWorld, db, dbMock, gateMock, inside, nexus, OPEN, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-profile-resolver.js', async (original) => ({ ...(await original<object>()), adsClientContextFor: async () => ({ profileId: 'P', region: 'EU' }) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), isAutomationHalted: async () => false }))

const { updateAdTargetWithSync } = await import('./ads-mutation.service.js')
const { inPress, personsWindow } = await import('./person-window.js')
const { listChanges } = await import('./ads-changes.service.js')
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

describe('the process ends in the middle of a press', () => {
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
