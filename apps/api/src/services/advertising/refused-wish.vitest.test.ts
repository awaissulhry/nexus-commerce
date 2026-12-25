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
  it.each(each)('$who refuses the give-back of 90 for $name: the bid from before the stop comes back, and the person is told', async ({ who, r }) => {
    await stopped(); expect((await wish(r, 90)).keptForAfterStop).toMatchObject({}); expect(await memories(r)).toEqual([2, 90, null])
    REFUSERS[who](r); later(60); await plan('hold'); later(5); await drain(); expect(await memories(r)).toEqual([2, r.old, null])
    expect(told()).toHaveLength(1); expect(told()[0]!.body).toMatch(new RegExp(`Test campaign.*€0\\.90.*€0\\.${r.old}`))
    const { items } = await inside(() => listChanges({ limit: 200 } as never)) as { items: Json[] }
    expect(items.find((i) => i.entity.id === r.id && i.stopped)).toMatchObject({ newValue: '90', oldValue: String(r.old), undoable: false, delivery: { state: 'CANCELLED' }, reason: expect.stringMatching(/^not sent: €0\.90.* was refused .*comes back: €0\.\d+$/) })
    if (who !== 'Amazon') world.gate = () => OPEN
    await looks('hold'); await comesBack(r, r.old)
  })
  it.each(each)('two wishes, $who refuses the second for $name: neither comes back', async ({ who, r }) => {
    await stopped(); await wish(r, 84); later(5); await wish(r, 90); REFUSERS[who](r); later(60); await plan('hold'); later(5); await drain(); if (who !== 'Amazon') world.gate = () => OPEN
    await looks('hold'); await comesBack(r, r.old); expect(sentOf(r)).not.toContain(84)
  })
  it.each(each)('one kept, one after the stop, $who refuses that one for $name: neither comes back', async ({ who, r }) => {
    await stopped(); await wish(r, 84); later(60); await plan('hold'); later(1); await wish(r, 90); REFUSERS[who](r); later(24); await drain(); if (who !== 'Amazon') world.gate = () => OPEN
    await looks('hold'); await comesBack(r, r.old); expect(sentOf(r)).not.toContain(84)
  })
  it.each(each)('the stop came while the wish waited, $who refuses its give-back for $name', async ({ who, r }) => {
    await wish(r, 90); later(5); await stopped(); expect(await memories(r)).toEqual([2, 90, null])
    REFUSERS[who](r); await plan('hold'); later(5); await drain(); if (who !== 'Amazon') world.gate = () => OPEN; await looks('hold'); await comesBack(r, r.old)
  })
  it.each(each)('in an hour that is raised, $who refuses the give-back of 90 for $name', async ({ who, r }) => {
    await plan('plus'); await drain(); await stopped(); await wish(r, 90); expect(await memories(r)).toEqual([2, 90, 90])
    REFUSERS[who](r); later(60); await plan('plus'); later(5); await drain(); if (who !== 'Amazon') world.gate = () => OPEN
    await looks('plus'); expect((atAmazon() as Json)[r.id]).toBe(r.hour); await looks('hold'); await comesBack(r, r.old)
  })
  it.each(each)('the hour ended while the stop was on, $who refuses the give-back of 90 for $name: the normal bid comes back, not the one of the hour', async ({ who, r }) => {
    await plan('plus'); await drain(); await stopped(); await wish(r, 90); REFUSERS[who](r); later(60); await plan('hold'); later(5); await drain(); if (who !== 'Amazon') world.gate = () => OPEN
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
  it.each(['Amazon', 'a closed campaign'] as const)('%s refuses the way back to a wish: the place from before the stop comes back, asked again without anybody', async (who) => {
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
