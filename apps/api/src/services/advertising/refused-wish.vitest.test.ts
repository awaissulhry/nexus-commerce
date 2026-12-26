/**
 * A person sets a bid while a stop at 2 cents holds the row, or while its way back still waits, and that bid is refused. Then it
 * is never sent, not later either as the way back of the stop, and the row does not stay at 2 cents: the bid from before the stop
 * comes back. When Amazon is only busy, the wish waits and is sent. The same for the places of a campaign. The real routes, the
 * hourly plan, the queue rows and the worker on PGlite; Amazon is a map (test-support/low-bid-world.ts). Every name is made up.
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
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), isAutomationHalted: async () => false, getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null }) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), guardLiveRun: async (_engine: string, run: () => Promise<unknown>) => ({ ran: true, value: await run() }) }))
vi.stubEnv('NEXUS_ENABLE_RANK_DEFEND', '1')

const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { runRankDefendOnce } = await import('../../jobs/ad-rank-defend.job.js')
const { notifyAutomation } = await import('./ads-automation-notify.service.js')
const { listChanges } = await import('./ads-changes.service.js')
const { finishGiveBacks } = await import('./ads-low-bid-watch.service.js')
const { giveBackStopMemory } = await import('./bid-brain/stop-memory.js')
const { restoreCampaignBids, suppressCampaignBids } = await import('./ads-bid-suppression.service.js')

type Json = Record<string, any>
const WINDOW = { stopWindow: 'person' } as const, TOP = 'PLACEMENT_TOP', REST = 'PLACEMENT_REST_OF_SEARCH'
const start = Date.now()
let now = 0
const at = (seconds: number) => { now = seconds; vi.setSystemTime(start + seconds * 1000) }
const later = (seconds: number) => at(now + seconds)
const drain = () => inside(() => drainAdsSyncOnce(500))
let app: FastifyInstance
const send = async (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => { const r = await app.inject({ method, url: `/api/advertising${url}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() as Json } }
const plan = async (key: 'min' | 'hold' | 'plus') => { await inside(() => db().adSchedule.update({ where: { id: 's' }, data: { defaultTargetKey: key } })); await inside(() => runRankDefendOnce()) }
/** What runs every quarter of an hour, for this long. */
const looks = async (key: 'hold' | 'plus', times = 6) => { for (let k = 0; k < times; k++) { later(900); await drain(); await plan(key); await inside(() => finishGiveBacks()); later(5); await drain() } }

interface Row { name: string; id: string; url: string; field: string; old: number; hour: number }
const KEYWORD: Row = { name: 'a keyword', id: 't1', url: '/ad-targets/t1', field: 'bidCents', old: 35, hour: 42 }
const DEFAULT: Row = { name: 'the default bid of an ad group', id: 'g', url: '/ad-groups/g', field: 'defaultBidCents', old: 40, hour: 48 }
const memories = async (r: Row) => inside(async () => {
  const b = (r.id === 'g' ? await db().adGroup.findUniqueOrThrow({ where: { id: 'g' } }) : await db().adTarget.findUniqueOrThrow({ where: { id: r.id } })) as unknown as Json
  return [b[r.field], b.suppressedFromBidCents, b.baseBidFromCents] as Array<number | null>
})
const wish = async (r: Row, cents: number, more: object = WINDOW) => { const { body } = await send('PATCH', r.url, { [r.field]: cents, ...more }); expect(body.ok).toBe(true); return body }
const sentOf = (r: Row) => world.sent.filter((s) => s.id === `X-${r.id}`).map((s) => s.cents)

/** Who refuses 90 and more. `asked`: how often Amazon was asked for each of them. */
let asked: Record<number, number> = {}
const REFUSERS = {
  'a limit': () => { world.gate = (ask) => (((ask as Json).intendedValueCents ?? 0) >= 90 ? denied('entity_bounds') : OPEN) },
  'a campaign that is closed for a while': () => { world.gate = () => denied('campaign_allowlist') },
  Amazon: (r: Row) => { world.refuses.set(`X-${r.id}`, (cents) => (cents >= 90 ? ((asked[cents] = (asked[cents] ?? 0) + 1), 'HTTP 400 INVALID_ARGUMENT bid') : null)) },
} as const
const each = (Object.keys(REFUSERS) as Array<keyof typeof REFUSERS>).flatMap((who) => [KEYWORD, DEFAULT].map((r) => ({ who, name: r.name, r })))
/** Who says no to the bid itself: a closed campaign does not, it only has to be opened. */
const judges = each.filter((e) => e.who !== 'a campaign that is closed for a while')
const told = () => vi.mocked(notifyAutomation).mock.calls.map(([n]) => n as unknown as Json).filter((n) => n.type === 'ads_wish_refused')

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 })
beforeAll(async () => {
  await openWorld()
  const { default: routes } = await import('../../routes/advertising.routes.js')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'u-1' }, __rbacResolved: { isOwner: true, permissions: new Set() } }); done() })
  app.addHook('preHandler', (_request, _reply, done) => { void inside(async () => done()) })
  await app.register(routes, { prefix: '/api' }); await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await closeWorld() })
beforeEach(async () => {
  await resetWorld(); world.gate = () => OPEN; asked = {}; vi.mocked(notifyAutomation).mockClear()
  await inside(async () => {
    for (const [key, more] of [['min', { pause: true, floorBidCents: 2 }], ['hold', { biasPct: 0 }], ['plus', { biasPct: 0, bidMode: 'deltaPct', bidDeltaPct: 20 }]] as const) await db().rankTarget.create({ data: { key, name: key, placement: TOP, ...more } as never })
    await db().adSchedule.create({ data: { id: 's', campaignId: 'c', name: 's', enabled: true, timezone: 'UTC', windows: [], defaultTargetKey: 'hold' } as never })
  })
  vi.useFakeTimers({ toFake: ['Date'] }); at(0)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.stubEnv('NEXUS_ENABLE_RANK_DEFEND', '1') })

/** The stop holds, and Amazon has its 2 cents. */
const stopped = async () => { await plan('min'); await drain(); later(600); await drain(); expect(atAmazon()).toMatchObject({ t1: 2, g: 2 }) }
const comesBack = async (r: Row, want: number) => {
  expect(await memories(r)).toEqual([want, null, null]); expect((atAmazon() as Json)[r.id]).toBe(want); expect(sentOf(r)).not.toContain(90); expect(sentOf(r)).not.toContain(108); expect(Object.values(asked).every((n) => n === 1)).toBe(true)
  expect(await nexus()).toMatchObject({ stop: 'none' })
}

describe('the stop is over, its way back still waits', () => {
  it.each(each)('$who refuses 90 for $name: the bid from before the stop comes back, 90 never', async ({ who, r }) => {
    await stopped(); await plan('hold'); later(1); await wish(r, 90); expect(await memories(r)).toEqual([90, 90, null])
    REFUSERS[who](r); later(24); await drain(); expect(await memories(r)).toEqual([2, r.old, null])
    world.gate = who === 'a campaign that is closed for a while' ? () => OPEN : world.gate; await looks('hold'); await comesBack(r, r.old)
  })
  it.each(each)('$who refuses the second of two wishes for $name: neither of them comes back', async ({ who, r }) => {
    await stopped(); await plan('hold'); later(1); await wish(r, 84); later(3); await wish(r, 90); REFUSERS[who](r); later(24); await drain()
    expect(await memories(r)).toEqual([2, r.old, null]); if (who !== 'Amazon') world.gate = () => OPEN
    await looks('hold'); await comesBack(r, r.old); expect(sentOf(r)).not.toContain(84)
  })
  it.each(each)('in an hour that is raised, $who refuses 90 for $name: the bid of the hour comes back, and after it the normal one', async ({ who, r }) => {
    await plan('plus'); await drain(); expect(await memories(r)).toEqual([r.hour, null, r.old]); await stopped(); await plan('plus'); later(1); await wish(r, 90)
    REFUSERS[who](r); later(24); await drain(); expect(await memories(r)).toEqual([2, r.hour, r.old]); if (who !== 'Amazon') world.gate = () => OPEN
    await looks('plus'); expect(await memories(r)).toEqual([r.hour, null, r.old]); expect((atAmazon() as Json)[r.id]).toBe(r.hour)
    await looks('hold'); await comesBack(r, r.old)
  })
  it.each([KEYWORD, DEFAULT])('Amazon is only busy: the wish waits, and is sent', async (r) => {
    await stopped(); await plan('hold'); later(1); await wish(r, 90); world.fail = 'HTTP 503 Service Unavailable'; for (const s of [24, 300, 900, 1800, 3600]) { later(s); await drain() }
    world.fail = null; await looks('hold'); expect(await memories(r)).toEqual([90, null, null]); expect((atAmazon() as Json)[r.id]).toBe(90); expect(told()).toEqual([])
  })
  it.each([KEYWORD, DEFAULT])('the person takes the 90 back: the bid from before the stop comes back', async (r) => {
    await stopped(); await plan('hold'); later(1); const { outboundQueueId } = await wish(r, 90); later(9)
    expect((await send('POST', '/mutations/stop', { ids: [outboundQueueId] })).body.ok).toBe(true); await looks('hold'); await comesBack(r, r.old)
  })
})

describe('the stop is still on, and the wish is kept for after it', () => {
  it.each(judges)('$who refuses the give-back of 90 for $name: the bid from before the stop comes back, and the person is told', async ({ who, r }) => {
    await stopped(); expect((await wish(r, 90)).keptForAfterStop).toMatchObject({}); expect(await memories(r)).toEqual([2, 90, null])
    REFUSERS[who](r); later(60); await plan('hold'); later(5); await drain(); expect(await memories(r)).toEqual([2, r.old, null])
    expect(told()).toHaveLength(1); expect(told()[0]!.body).toMatch(new RegExp(`Test campaign.*€0\\.90.*€0\\.${r.old}`))
    const { items } = await inside(() => listChanges({ limit: 200 } as never)) as { items: Json[] }
    expect(items.find((i) => i.entity.id === r.id && i.stopped)).toMatchObject({ newValue: '90', oldValue: String(r.old), undoable: false, delivery: { state: 'CANCELLED' }, reason: expect.stringMatching(/^not sent: €0\.90.* was refused .*comes back: €0\.\d+$/) })
    world.gate = () => OPEN
    await looks('hold'); await comesBack(r, r.old)
  })
  it.each(judges)('two wishes, $who refuses the second for $name: the first comes back, nobody refused that one', async ({ who, r }) => {
    await stopped(); await wish(r, 84); later(5); await wish(r, 90); REFUSERS[who](r); later(60); await plan('hold'); later(5); await drain(); expect(await memories(r)).toEqual([2, 84, null])
    await looks('hold'); await comesBack(r, 84)
  })
  it.each(judges)('two cuts, 20 and then 15, and Amazon refuses the 15 for $name: 20 comes back, not the bid from before the cut', async ({ who, r }) => {
    if (who !== 'Amazon') return
    await stopped(); await wish(r, 20); later(3_000); await wish(r, 15); world.refuses.set(`X-${r.id}`, (cents) => (cents === 15 ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); later(60); await plan('hold'); later(5); await drain()
    await looks('hold'); expect(await memories(r)).toEqual([20, null, null]); expect((atAmazon() as Json)[r.id]).toBe(20)
  })
  it.each([KEYWORD, DEFAULT])('one kept, two more in the 20 seconds after the stop, and Amazon refuses all three: the bid from before the stop comes back', async (r) => {
    await stopped(); await wish(r, 69); later(600); await plan('hold'); later(1); await wish(r, 80); later(3); await wish(r, 77); world.refuses.set(`X-${r.id}`, (cents) => (cents >= 60 ? 'HTTP 400 INVALID_ARGUMENT bid' : null))
    later(26); await drain(); expect(await memories(r)).toEqual([2, 69, null]); await looks('hold', 4); expect(await memories(r)).toEqual([r.old, null, null]); expect((atAmazon() as Json)[r.id]).toBe(r.old)
  })
  it.each([KEYWORD, DEFAULT])('the same bid wished twice, with others between, and Amazon refuses all of them: asked for once, nothing above it is, and the bid from before the stop comes back', async (r) => {
    await stopped(); for (const cents of [72, 96, 83, 72]) { await wish(r, cents); later(600) } world.refuses.set(`X-${r.id}`, (cents) => { if (cents < 63) return null; asked[cents] = (asked[cents] ?? 0) + 1; return 'HTTP 400 INVALID_ARGUMENT bid' })
    await plan('hold'); await looks('hold', 14); expect(await memories(r)).toEqual([r.old, null, null]); expect((atAmazon() as Json)[r.id]).toBe(r.old); expect(asked).toEqual({ 72: 1 })
  })
  const BY = { engine: 'automation:budget-manager-cron', person: 'user:budget-manager' } as const
  it.each((['engine', 'person', 'clock'] as const).flatMap((who) => ['campaign_allowlist', 'connection', 'automation_halted'].flatMap((closed) => [20, 90].flatMap((cents) => [KEYWORD, DEFAULT].map((r) => ({ who, closed, cents, name: r.name, r }))))))('$who ends the stop while it is closed ($closed), and it opens later: $cents for $name comes back, whoever pressed', async ({ who, closed, cents, r }) => {
    if (who === 'clock') await stopped(); else { await inside(() => suppressCampaignBids('c', { actor: BY[who], manual: who === 'person', reason: 'test' })); later(1); await drain(); await drain() }
    later(60); await wish(r, cents); expect(await memories(r)).toEqual([2, cents, null]); world.gate = () => denied(closed); later(600)
    if (who === 'clock') await plan('hold'); else await inside(() => restoreCampaignBids('c', { actor: BY[who], manual: who === 'person', reason: 'over' }))
    for (let k = 0; k < 3; k++) { later(900); await drain(); await inside(() => finishGiveBacks()) } expect(await memories(r)).toEqual([2, cents, null]); expect(told()).toEqual([])
    world.gate = () => OPEN; for (let k = 0; k < 8; k++) { later(900); await drain(); await inside(() => finishGiveBacks()); later(5); await drain() }
    expect(await memories(r)).toEqual([cents, null, null]); expect((atAmazon() as Json)[r.id]).toBe(cents); expect(sentOf(r)).not.toContain(r.old)
  })
  it.each([1, 6, 20])('a stop that lasts %i days: the wishes at its beginning are found, and the higher one that was given up is not asked for', async (days) => {
    const r = KEYWORD; await stopped(); await wish(r, 84); later(5); await wish(r, 96)
    await inside(async () => { for (const t of ['AdMutation', 'AdvertisingActionLog', 'OutboundSyncQueue']) await db().$executeRawUnsafe(`UPDATE "${t}" SET "createdAt" = "createdAt" - interval '${days} days'`) })
    await wish(r, 90); world.refuses.set(`X-${r.id}`, (cents) => (cents >= 90 ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); later(60); await plan('hold'); await looks('hold', 4)
    expect(await memories(r)).toEqual([84, null, null]); expect((atAmazon() as Json)[r.id]).toBe(84); expect(sentOf(r)).not.toContain(96)
  })
  it.each([KEYWORD, DEFAULT])('a number that was refused, a next stop, and the person sets it again: a new wish does not wait for the old refusal', async (r) => {
    await stopped(); await wish(r, 72); refuse(r, over(50)); later(60); await plan('hold'); later(30); await drain(); expect(await memories(r)).toEqual([2, r.old, null])
    later(5); await plan('min'); await drain(); open(r); later(5); await wish(r, 72); later(1_200); await plan('hold'); await looks('hold', 2)
    expect(await memories(r)).toEqual([72, null, null]); expect((atAmazon() as Json)[r.id]).toBe(72)
  })
  /** What went round for ever, or came back too high: each kind by name, with what Amazon refuses and what is right. `min`/`hold`: the stop begins and ends. */
  const over = (k: number) => (c: number) => c >= k, only = (k: number) => (c: number) => c === k, under = (k: number) => (c: number) => c < k && c > 5
  const refuse = (r: Row, no: (c: number) => boolean) => world.refuses.set(`X-${r.id}`, (c) => { if (!no(c)) return null; asked[c] = (asked[c] ?? 0) + 1; return 'HTTP 400 INVALID_ARGUMENT bid' })
  const open = (r: Row) => { world.refuses.delete(`X-${r.id}`); world.gate = () => OPEN }
  const setOld = async (r: Row, cents: number) => { world.amazon.set(`X-${r.id}`, cents); await inside(() => (r.id === 'g' ? db().adGroup.update({ where: { id: 'g' }, data: { defaultBidCents: cents } }) : db().adTarget.update({ where: { id: r.id }, data: { bidCents: cents } }))) }
  const wishes = async (r: Row, ...list: number[]) => { for (const c of list) { later(5); await wish(r, c) } }
  type Kind = [string, { old?: number; first?: number; land?: boolean; again?: boolean; list: number[]; no: (c: number) => boolean; right: number | null }]
  const KINDS: Kind[] = [
    ['old 60; 84, 60; all refused: 60 is asked for twice, then a person is told', { old: 60, list: [84, 60], no: over(50), right: null }],
    ['old 60; 84, 60; only 60 refused: not the 84 they had given up', { old: 60, list: [84, 60], no: only(60), right: null }],
    ['old 60; 84, 60, 84; over 80 refused', { old: 60, list: [84, 60, 84], no: over(80), right: 60 }],
    ['84, then 20; only the 20 refused: the bid from before, not the 84', { list: [84, 20], no: under(30), right: 0 }],
    ['72; stopped again at once; 96, 72; all refused', { first: 72, again: true, list: [96, 72], no: over(50), right: 0 }],
    ['72 refused; next stop 96, refused too', { first: 72, list: [96], no: over(50), right: 0 }],
    ['72 lands; next stop 96, 72; both refused now: 72 twice, then a person is told', { first: 72, land: true, list: [96, 72], no: over(50), right: null }],
    ['72 lands; next stop 96, 72, 96; over 80 refused', { first: 72, land: true, list: [96, 72, 96], no: over(80), right: 72 }],
  ]
  it.each(KINDS.flatMap(([what, k]) => [KEYWORD, DEFAULT].map((r) => [what, r.name, k, r] as const)))('%s (%s)', async (_what, _name, k, r) => {
    if (k.old) await setOld(r, k.old)
    await stopped()
    if (k.first) { await wishes(r, k.first); if (!k.land) refuse(r, k.no); later(1_200); await plan('hold'); if (!k.again) await looks('hold', 4); if (k.land) expect(await memories(r)).toEqual([k.first, null, null]); later(5); await plan('min'); await drain(); await drain() }
    await wishes(r, ...k.list); refuse(r, k.no); asked = {}; later(1_200); await plan('hold'); await looks('hold', 60)
    const right = k.right === 0 ? (k.old ?? r.old) : k.right
    if (right != null) { expect(await memories(r)).toEqual([right, null, null]); expect((atAmazon() as Json)[r.id]).toBe(right) }
    else { // nothing that may come back is taken: it closes, and a person is told, once
      expect((await memories(r)).slice(0, 2)).toEqual([2, k.list.at(-1)]); expect((await nexus()).stop).toBe('none')
      expect(vi.mocked(notifyAutomation).mock.calls.filter(([n]) => n.type === 'ads_low_bids_refused')).toHaveLength(1)
    }
    expect(Math.max(...Object.values(asked))).toBeLessThanOrEqual(2)
  })
  it.each([[KEYWORD, 20], [KEYWORD, 90], [DEFAULT, 20], [DEFAULT, 90]] as const)('the campaign is closed for Nexus when the stop ends, and open again later: that says nothing of the wish, it is what comes back', async (r, cents) => {
    await stopped(); await wish(r, cents); world.gate = () => denied('campaign_allowlist'); later(600); await plan('hold'); await looks('hold', 3); expect(await memories(r)).toEqual([2, cents, null]); expect(told()).toEqual([])
    world.gate = () => OPEN; await looks('hold', 4); expect(await memories(r)).toEqual([cents, null, null]); expect((atAmazon() as Json)[r.id]).toBe(cents); expect(sentOf(r)).not.toContain(r.old)
  })
  it.each(judges)('one kept, one after the stop, $who refuses that one for $name: the kept one comes back', async ({ who, r }) => {
    await stopped(); await wish(r, 84); later(60); await plan('hold'); later(1); await wish(r, 90); REFUSERS[who](r); later(24); await drain(); expect(await memories(r)).toEqual([2, 84, null])
    await looks('hold'); await comesBack(r, 84)
  })
  it.each(judges)('the stop came while the wish waited, $who refuses its give-back for $name', async ({ who, r }) => {
    await wish(r, 90); later(5); await stopped(); expect(await memories(r)).toEqual([2, 90, null])
    REFUSERS[who](r); await plan('hold'); later(5); await drain(); world.gate = () => OPEN; await looks('hold'); await comesBack(r, r.old)
  })
  it.each(judges)('in an hour that is raised, $who refuses the give-back of 90 for $name', async ({ who, r }) => {
    await plan('plus'); await drain(); await stopped(); await wish(r, 90); expect(await memories(r)).toEqual([2, 90, 90])
    REFUSERS[who](r); later(60); await plan('plus'); later(5); await drain(); world.gate = () => OPEN
    await looks('plus'); expect((atAmazon() as Json)[r.id]).toBe(r.hour); await looks('hold'); await comesBack(r, r.old)
  })
  it.each(judges)('the hour ended while the stop was on, $who refuses the give-back of 90 for $name: the normal bid comes back, not the one of the hour', async ({ who, r }) => {
    await plan('plus'); await drain(); await stopped(); await wish(r, 90); REFUSERS[who](r); later(60); await plan('hold'); later(5); await drain(); world.gate = () => OPEN
    await looks('hold'); await comesBack(r, r.old); expect(sentOf(r).slice(-1)).toEqual([r.old])
  })
  it.each([KEYWORD, DEFAULT])('refused for a reason that is not the bid (ads are halted), or Amazon is busy: the wish waits, and is sent', async (r) => {
    await stopped(); await wish(r, 90); world.gate = (ask) => (ask.manual ? OPEN : denied('automation_halted')); later(60); await plan('hold'); later(5); await drain(); await looks('hold', 3)
    expect((await memories(r))[1]).toBe(90); world.gate = () => OPEN; world.fail = 'HTTP 429 Too Many Requests'; await looks('hold', 2); world.fail = null; await looks('hold')
    expect(await memories(r)).toEqual([90, null, null]); expect((atAmazon() as Json)[r.id]).toBe(90); expect(told()).toEqual([])
  })
  it('a wish that Amazon took once is a bid like any other: a later refusal of it brings no bid of long ago', async () => {
    const r = KEYWORD; await stopped(); await wish(r, 90); later(60); await plan('hold'); later(5); await drain(); expect(atAmazon().t1).toBe(90)
    later(3_000); await plan('min'); await drain(); later(600); REFUSERS['a limit'](); await plan('hold'); later(5); await drain(); await looks('hold', 2)
    expect((await memories(r))[1]).toBe(90); world.gate = () => OPEN; await looks('hold'); expect(await memories(r)).toEqual([90, null, null])
  })
  it('Amazon refuses the bid from before the stop too: people are told after it was asked for twice, not after the wish and once', async () => {
    const r = KEYWORD; await stopped(); await wish(r, 90); world.refuses.set('X-t1', (cents) => (cents > 2 ? 'HTTP 400 INVALID_ARGUMENT bid' : null)); later(60); await plan('hold'); later(5); await drain()
    const refused = () => vi.mocked(notifyAutomation).mock.calls.filter(([n]) => n.type === 'ads_low_bids_refused').length
    await looks('hold', 2); expect(refused()).toBe(0); expect(await memories(r)).toEqual([2, 35, null]); expect(await nexus()).toMatchObject({ stop: 'lifting' })
    later(7 * 3_600); await looks('hold', 2); expect(refused()).toBe(1)
  })
})

describe('a person stops their bid after a stop had begun and ended while it still waited', () => {
  it.each([[KEYWORD, false], [KEYWORD, true], [DEFAULT, false], [DEFAULT, true]] as const)('the bid from before it comes back, and stays the one a next stop remembers', async (r, again) => {
    const id = (await wish(r, 59)).outboundQueueId as string; later(5); await plan('min'); later(5); await drain(); await plan('hold')
    expect(await memories(r)).toEqual([59, 59, null]); expect((await send('DELETE', `/mutations/${id}`)).body).toMatchObject({ ok: true })
    if (again) { later(300); await plan('min'); await drain(); expect((await memories(r))[1]).toBe(r.old); later(900); await plan('hold') }
    later(30); await drain(); await looks('hold', 3); expect(await memories(r)).toEqual([r.old, null, null]); expect((atAmazon() as Json)[r.id]).toBe(r.old); expect(sentOf(r)).not.toContain(59)
  })
})

describe('two changes of one bid within the 20 seconds, and the person stops the second one', () => {
  it.each([[KEYWORD, true, 12, 60], [KEYWORD, false, 12, 60], [KEYWORD, true, 23, 0], [KEYWORD, false, 23, 0], [DEFAULT, true, 12, 60], [DEFAULT, true, 23, 0]] as const)('%o, a stop begins between them and the end: %s, stopped at %i s: what stood when they pressed Stop comes back, and nobody says that it was refused', async (r, stop, at, right) => {
    await wish(r, 60); later(5); const id = (await wish(r, 70)).outboundQueueId as string; later(3); if (stop) await plan('min'); await drain()
    if (at > 20) { later(13); await drain(); later(at - 21) } else later(at - 8)
    expect((await send('DELETE', `/mutations/${id}`)).body).toMatchObject({ ok: true }); later(20); await drain(); later(15); await drain(); if (stop) { later(1_200); await plan('hold') } await looks('hold', 4)
    expect(await memories(r)).toEqual([right || r.old, null, null]); expect((atAmazon() as Json)[r.id]).toBe(right || r.old); expect(told()).toEqual([])
  })
})

describe('a wish that was refused before this release', () => {
  /** What the release before leaves: the row holds 2 cents and remembers the refused 90; the bid from before the stop stands in its log only. */
  const leftBy = async (r: Row, how: 'Amazon' | 'a limit', left: { log?: boolean; history?: Array<[number, number]>; loweredAgain?: boolean }) => {
    const entityType = r.id === 'g' ? 'AD_GROUP' : 'AD_TARGET', ago = (minutes: number) => new Date(start - minutes * 60_000), field = r.id === 'g' ? 'defaultBid' : 'bid'
    await inside(async () => {
      if (r.id === 'g') await db().adGroup.update({ where: { id: 'g' }, data: { defaultBidCents: 2, suppressedFromBidCents: 90 } }); else await db().adTarget.update({ where: { id: r.id }, data: { bidCents: 2, suppressedFromBidCents: 90 } })
      await db().campaign.update({ where: { id: 'c' }, data: { bidsSuppressedAt: ago(120), bidsSuppressedBy: 'automation:rank-defend-s', bidsSuppressedFloorCents: 2 } })
      const q = await db().outboundSyncQueue.create({ data: { targetChannel: 'AMAZON', syncStatus: how === 'Amazon' ? 'FAILED' : 'SKIPPED', syncType: 'AD_BID_UPDATE', payload: { manual: true, actor: 'user:u-1', entityType, entityId: r.id }, createdAt: ago(60) } as never })
      await db().adMutation.create({ data: { entityType, entityId: r.id, field, previousValue: '2', intendedValue: '90', state: how === 'Amazon' ? 'FAILED' : 'CANCELLED', actor: 'user:u-1', outboundQueueId: q.id, idempotencyKey: 'old-1', lastError: how === 'Amazon' ? 'HTTP 400 INVALID_ARGUMENT bid' : 'entity_bounds: over the highest bid', createdAt: ago(60) } as never })
      if (left.log !== false) await db().advertisingActionLog.create({ data: { userId: 'user:u-1', actionType: 'AD_BID_UPDATE', entityType, entityId: r.id, outboundQueueId: q.id, amazonResponseStatus: how === 'Amazon' ? 'FAILED' : 'SKIPPED', payloadBefore: { [r.field]: 2, suppressedFromBidCents: r.old }, payloadAfter: { [r.field]: 90, suppressedFromBidCents: 90 }, createdAt: ago(60) } as never })
      // The release before does not say on its lines which ones are a stop's own.
      if (left.loweredAgain) {
        const own = await db().outboundSyncQueue.create({ data: { targetChannel: 'AMAZON', syncStatus: 'SUCCESS', syncType: 'AD_BID_UPDATE', payload: { force: true, actor: 'automation:rank-defend-s', entityType, entityId: r.id }, createdAt: ago(30) } as never })
        await db().adMutation.create({ data: { entityType, entityId: r.id, field, previousValue: '90', intendedValue: '2', state: 'APPLIED', actor: 'automation:rank-defend-s', outboundQueueId: own.id, idempotencyKey: 'old-2', createdAt: ago(30) } as never })
      }
      for (const [k, [was, now]] of (left.history ?? []).entries()) await db().campaignBidHistory.create({ data: { entityType, entityId: r.id, campaignId: 'c', field, oldValue: String(was), newValue: String(now), changedBy: now === 2 ? 'automation:rank-defend-s' : 'user:u-1', changedAt: ago(200 - k * 40) } })
    })
    world.amazon.set(`X-${r.id}`, 2)
  }
  it.each(judges.flatMap((j) => [{ ...j, more: 'and that was all', loweredAgain: false }, { ...j, more: 'and the stop lowered it once more', loweredAgain: true }]))('$who had refused it for $name, $more: it is not asked for again, the bid from before the stop comes back', async ({ who, r, loweredAgain }) => {
    await leftBy(r, who === 'Amazon' ? 'Amazon' : 'a limit', { loweredAgain }); await plan('hold'); later(5); await drain(); await looks('hold', 3)
    expect(await memories(r)).toEqual([r.old, null, null]); expect((atAmazon() as Json)[r.id]).toBe(r.old); expect(sentOf(r)).not.toContain(90)
  })
  it.each(judges)('$who had refused it for $name, and the person sets the same number again while the stop is on: a new wish, so it is asked for', async ({ who, r }) => {
    await leftBy(r, who === 'Amazon' ? 'Amazon' : 'a limit', {}); later(60); expect(await wish(r, 90)).toMatchObject({ keptForAfterStop: { bidCents: 90, nowCents: 2 } }); later(1_200); await plan('hold'); await looks('hold', 4)
    expect(await memories(r)).toEqual([90, null, null]); expect((atAmazon() as Json)[r.id]).toBe(90); expect(told()).toEqual([])
  })
  it.each([KEYWORD, DEFAULT])('no log says what it had replaced: it goes to the last bid that Amazon really had, not to 2 cents for good', async (r) => {
    await leftBy(r, 'Amazon', { log: false, history: [[33, r.old], [r.old, 2]] }); REFUSERS.Amazon(r); await plan('hold'); later(5); await drain(); await looks('hold', 40)
    expect(await memories(r)).toEqual([r.old, null, null]); expect((atAmazon() as Json)[r.id]).toBe(r.old)
    expect(asked[90]).toBeUndefined() // it was refused before this release, and the bid history knows the one before it
  })
  it('and when nobody knows an older bid, a person is told, once, which bid and what to do', async () => {
    await leftBy(KEYWORD, 'Amazon', { log: false }); REFUSERS.Amazon(KEYWORD); await plan('hold'); later(5); await drain(); await looks('hold', 60)
    const notes = vi.mocked(notifyAutomation).mock.calls.map(([n]) => n as unknown as Json).filter((n) => n.type === 'ads_low_bids_refused')
    expect(notes).toHaveLength(1); expect(notes[0]!.body).toMatch(/Test campaign · kw t1: €0\.02 now.*nobody knows.*set (it|the bid)/i)
  })
})

describe('places, while a stop holds them at 0 % or their way back waits', () => {
  const live = () => Object.fromEntries(((world.lanes.get('X-c') ?? []) as Array<{ placement: string; percentage: number }>).map((l) => [l.placement, l.percentage]))
  const campaign = () => inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'c' } })) as Promise<Json>
  const set = async (top: number, rest: number, saved: object | null) => { const p = [{ placement: TOP, percentage: top }, { placement: REST, percentage: rest }]; world.lanes.set('X-c', p); await inside(() => db().campaign.update({ where: { id: 'c' }, data: { dynamicBidding: { placementBidding: p }, ...(saved ? { suppressedFromPlacements: saved } : {}) } as never })) }
  const held = () => set(0, 0, [{ placement: TOP, percentage: 50 }, { placement: REST, percentage: 30 }])
  const back = () => inside(() => giveBackStopMemory('c', { actor: 'automation:low-bid-finish', reason: 'the stop is over' }))
  const top80 = (more: object = WINDOW) => send('PATCH', '/campaigns/c/placements', { partial: true, adjustments: [{ placement: TOP, percentage: 80 }], ...more })
  const NO = { Amazon: () => { world.fail = 'HTTP 400 INVALID_ARGUMENT placement' }, 'a closed campaign': () => { world.gate = () => denied('campaign_allowlist') } }
  const open = () => { world.fail = null; world.gate = () => OPEN }

  it.each([['Amazon', WINDOW], ['Amazon', {}], ['a closed campaign', WINDOW], ['a closed campaign', {}]] as const)('%s refuses the wish itself (%o): the places from before the stop come back', async (who, more) => {
    await held(); if (more !== WINDOW) NO[who](); await top80(more); NO[who](); later(25); await drain(); open()
    expect((await campaign()).dynamicBidding.placementBidding.find((l: Json) => l.placement === TOP).percentage).toBe(0)
    later(900); await back(); expect(live()).toMatchObject({ [TOP]: 50, [REST]: 30 }); expect((await campaign()).suppressedFromPlacements).toBeNull()
    expect(world.sentLanes.some((s) => s.lanes.some((l) => l.percentage === 80))).toBe(false)
  })
  it('a closed campaign says nothing of the wish: it waits, and is what comes back', async () => {
    await held(); await top80({}); await set(0, 0, null); later(900); NO['a closed campaign'](); await back(); open(); expect(told()).toEqual([]); later(900); await back(); expect(live()).toMatchObject({ [TOP]: 80, [REST]: 30 })
  })
  it.each([['after a refused wish', { before: 50 }, 80], ['with no wish', {}, 50], ['that waited for a person', { left: 0 }, 50]] as const)('Amazon refuses a way back for good, %s: asked twice, hours apart, then a person is told, once', async (_how, more, percentage) => {
    await set(0, 0, [{ placement: TOP, percentage, ...more }, { placement: REST, percentage: 30, ...('left' in more ? more : {}) }]); NO.Amazon(); const wish = percentage === 80 ? 1 : 0
    const tries = () => inside(() => db().advertisingActionLog.count({ where: { actionType: 'update_placement_bidding' } })), notes = () => vi.mocked(notifyAutomation).mock.calls.map(([n]) => n as unknown as Json).filter((n) => n.type === 'ads_places_refused')
    later(900); await back(); for (let k = 0; k < 8; k++) { later(900); await inside(() => finishGiveBacks()) } expect(await tries()).toBe(1 + wish); expect(notes()).toEqual([])
    for (let k = 0; k < 96; k++) { later(900); await inside(() => finishGiveBacks()) } expect(await tries()).toBe(2 + wish)
    expect(notes()).toHaveLength(1); expect(notes()[0]!.body).toMatch(/Test campaign.*top of search 50 %.*rest of search 30 %/s); expect((await campaign()).suppressedFromPlacements).toEqual(expect.arrayContaining([expect.objectContaining({ placement: TOP, percentage: 50 })]))
    // The next stop ends, and Amazon takes them: they come back.
    open(); later(900); await back(); expect(live()).toMatchObject({ [TOP]: 50, [REST]: 30 }); expect((await campaign()).suppressedFromPlacements).toBeNull()
  })
  it.each((['automation:rank-defend-s', 'user:budget-manager', 'automation:low-bid-finish'] as const).flatMap((actor) => ['campaign_allowlist', 'connection', 'automation_halted'].flatMap((closed) => [true, false].map((wished) => ({ actor, closed, wished })))))('closed ($closed) when $actor ends the stop, a wish: $wished: the places wait without a line in the log, a person is told once after a day, and they come back when it opens', async ({ actor, closed, wished }) => {
    await set(0, 0, [{ placement: TOP, percentage: wished ? 80 : 50, ...(wished ? { before: 50 } : {}) }, { placement: REST, percentage: 30 }]); world.gate = () => denied(closed); const want = { [TOP]: wished ? 80 : 50, [REST]: 30 }
    const lines = () => inside(() => db().advertisingActionLog.count({ where: { actionType: 'update_placement_bidding' } })), notes = () => vi.mocked(notifyAutomation).mock.calls.map(([n]) => n as unknown as Json).filter((n) => n.type === 'ads_places_waiting')
    later(900); await inside(() => giveBackStopMemory('c', { actor, manual: actor.startsWith('user:'), reason: 'over' })); const first = await lines(); expect(first).toBeLessThanOrEqual(1)
    for (let k = 0; k < 8; k++) { later(900); await inside(() => finishGiveBacks()) } expect(await lines()).toBe(first); expect(notes()).toEqual([]); expect(told()).toEqual([])
    later(24 * 3_600); for (let k = 0; k < 3; k++) { later(900); await inside(() => finishGiveBacks()) } expect(notes()).toHaveLength(1); expect(notes()[0]!.body).toMatch(/Test campaign: top of search (80|50) %, rest of search 30 % could not come back since/)
    open(); later(900); await inside(() => finishGiveBacks()); expect(live()).toMatchObject(want); expect((await campaign()).suppressedFromPlacements).toBeNull(); expect(await lines()).toBe(first + 1)
  })
  it('refused twice, and a person sets the place by hand, as they were told to: theirs stays, and comes back after the next stop too', async () => {
    await set(0, 0, [{ placement: TOP, percentage: 50 }, { placement: REST, percentage: 30 }]); NO.Amazon(); later(900); await back(); for (let k = 0; k < 30; k++) { later(900); await inside(() => finishGiveBacks()) }
    open(); await send('PATCH', '/campaigns/c/placements', { partial: true, adjustments: [{ placement: TOP, percentage: 40 }] }); expect(live()).toMatchObject({ [TOP]: 40 })
    for (let k = 0; k < 8; k++) { later(900); await inside(() => finishGiveBacks()) } expect(live()).toMatchObject({ [TOP]: 40 })
    await set(0, 0, (await campaign()).suppressedFromPlacements); later(900); await back(); expect(live()).toMatchObject({ [TOP]: 40, [REST]: 30 }); expect((await campaign()).suppressedFromPlacements).toBeNull()
  })
  it.each(['Amazon'] as const)('%s refuses the way back to a wish: the place from before the stop comes back, asked again without anybody', async (who) => {
    await held(); await top80({}); expect(live()).toMatchObject({ [TOP]: 80 }); await set(0, 0, null)
    later(900); NO[who](); await back(); open(); expect(told()).toHaveLength(1)
    for (let k = 0; k < 3; k++) { later(900); await inside(() => finishGiveBacks()) }
    expect(live()).toMatchObject({ [TOP]: 50, [REST]: 30 }); expect((await campaign()).suppressedFromPlacements).toBeNull()
  })
  it('the 80 % came while the way back waited for it, and the way back is refused: the 50 % comes back', async () => {
    await held(); await top80(); later(3); await back(); later(22); await drain(); expect(live()).toMatchObject({ [TOP]: 80, [REST]: 0 })
    later(900); NO.Amazon(); await back(); open(); for (let k = 0; k < 3; k++) { later(900); await inside(() => finishGiveBacks()) }
    expect(live()).toMatchObject({ [TOP]: 50, [REST]: 30 })
  })
  it('Amazon is only busy: the 80 % stays the wish, and is what comes back', async () => {
    await held(); await top80({}); await set(0, 0, null); later(900); world.gate = (ask) => (ask.manual ? OPEN : denied('automation_halted')); await back(); world.gate = () => OPEN
    later(900); await back(); expect(live()).toMatchObject({ [TOP]: 80, [REST]: 30 }); expect(told()).toEqual([])
  })
})
