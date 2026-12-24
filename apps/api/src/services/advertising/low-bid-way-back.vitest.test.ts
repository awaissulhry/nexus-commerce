/**
 * The bids a stop lowered always come back (low-bid-memory.ts): the bid before is forgotten only once Amazon holds it
 * again. The real suppression service, mutation layer, queue and ads worker on PGlite; Amazon is a map and the write gate
 * answers what each test says (test-support/low-bid-world.ts).
 *
 *   refused    the gate says no between the queue and Amazon, for any reason: memory and mark stay, and the next call asks
 *   failed     Amazon is busy, or refuses the value, or the row goes stale: the same
 *   cut off    a restart half-way down leaves a stop, not a low bid nobody owns
 *   meanwhile  a new stop during the give-back wins and keeps the bid before; two writes waiting tell the truth
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { HALTED, OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, denied, destinationMock, gateMock, inside, later, nexus, openWorld, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('../outbound-destination.js', (original) => destinationMock(original as never))
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))

const stops = await import('./ads-bid-suppression.service.js')
const { updateAdTargetWithSync } = await import('./ads-mutation.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { giveBackStep, waitBeforeRetry } = await import('./low-bid-memory.js')

const RANK = 'automation:rank-defend-plan1' as const
const drain = () => inside(() => drainAdsSyncOnce(200))
const goLow = async (floorCents?: number) => { await inside(() => stops.suppressCampaignBids('c', { actor: RANK, floorCents, reason: 'night' })); await drain() }
const giveBack = (opts: object = {}) => inside(() => stops.restoreCampaignBids('c', { actor: RANK, reason: 'day', ...opts }))
const LOW = { stop: 'on', by: RANK, g: [2, 40], t1: [2, 35], t2: [2, 60] }
const FREE = { stop: 'none', by: null, g: [40, null], t1: [35, null], t2: [60, null] }
const FULL = { g: 40, t1: 35, t2: 60 }
const FLOORED = { g: 2, t1: 2, t2: 2 }

vi.setConfig({ testTimeout: 60_000 })
beforeAll(openWorld, 180_000)
afterAll(closeWorld, 30_000)
beforeEach(resetWorld)

describe('a normal night', () => {
  it('low once, back once; the memory and the mark go only when Amazon holds the bids again', async () => {
    await goLow()
    expect(await nexus()).toEqual(LOW)
    expect(atAmazon()).toEqual(FLOORED)

    expect(await giveBack()).toBe(3)
    // Queued, not landed: everything that is needed to ask again is still there.
    expect(await nexus()).toEqual({ stop: 'lifting', by: RANK, g: [40, 40], t1: [35, 35], t2: [60, 60] })
    // Asked again meanwhile: nothing is written twice.
    expect(await giveBack()).toBe(0)
    await drain()
    expect(await nexus()).toEqual(FREE)
    expect(atAmazon()).toEqual(FULL)
    expect(world.sent.filter((s) => s.cents > 2)).toHaveLength(3)
  })

  it('a bid under the stop\'s bid never moves, and a campaign with nothing to lower comes back at once', async () => {
    await inside(async () => { await db().adTarget.updateMany({ data: { bidCents: 2 } }); await db().adGroup.updateMany({ data: { defaultBidCents: 2 } }) })
    await goLow()
    expect(await nexus()).toEqual({ stop: 'on', by: RANK, g: [2, null], t1: [2, null], t2: [2, null] })
    await giveBack()
    expect((await nexus()).stop).toBe('none')
    expect(world.sent).toEqual([])
  })
})

describe('the way back is refused after it was queued', () => {
  for (const why of ['automation_halted', 'connection', 'connection_writes', 'campaign_allowlist', 'authority_pin', 'owner_locked', 'entity_bounds', 'value_cap', 'market_limits']) {
    it(`${why}: the old bids are kept, and come back when it is over`, async () => {
      await goLow()
      await giveBack()
      world.gate = (ask) => (ask.isSuppression ? OPEN : denied(why))
      await drain()
      expect(atAmazon()).toEqual(FLOORED)
      expect(await nexus()).toEqual({ ...LOW, stop: 'lifting' })

      world.gate = () => OPEN
      await giveBack(); await drain()
      expect(atAmazon()).toEqual(FULL)
      expect(await nexus()).toEqual(FREE)
    })
  }

  it('asked again and again while it is refused: the gate is asked once, and nothing piles up in the queue', async () => {
    await goLow()
    world.gate = HALTED
    await giveBack(); await drain()
    const rows = () => inside(() => db().outboundSyncQueue.count())
    const before = await rows()
    world.asked = 0
    const out = stops.newGiveBackOut()
    for (let i = 0; i < 5; i++) { expect(await giveBack({ out })).toBe(0); await drain() }
    expect(world.asked).toBe(5)
    expect(await rows()).toBe(before)
    expect(out).toMatchObject({ failed: 3, refused: expect.stringContaining('automation_halted') })
    expect(await nexus()).toEqual({ ...LOW, stop: 'lifting' })
  })
})

describe('Amazon does not take the way back', () => {
  it('busy for longer than three tries: the same rows keep asking, and the bids come back', async () => {
    await goLow()
    await giveBack()
    world.fail = 'HTTP 429 too many requests'
    for (let i = 0; i < 6; i++) { await drain(); await later(0) }
    expect(atAmazon()).toEqual(FLOORED)
    expect((await nexus()).t1).toEqual([35, 35])
    const waiting = await inside(() => db().outboundSyncQueue.findMany({ where: { syncStatus: 'PENDING' }, select: { retryCount: true, isDead: true } }))
    expect(waiting).toEqual([1, 2, 3].map(() => ({ retryCount: 6, isDead: false })))
    world.fail = null
    await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual(FREE)
  })

  it('refused for good: Nexus shows the low bid Amazon holds, keeps the old one, and asks again hours later', async () => {
    await goLow()
    await giveBack()
    world.fail = 'HTTP 400 bad request: bid is higher than the budget'
    await drain()
    expect(await nexus()).toEqual({ ...LOW, stop: 'lifting' })
    world.fail = null
    // Not at once: the same value a minute later gets the same answer.
    expect(await giveBack()).toBe(0)
    await later()
    await giveBack(); await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual(FREE)
  })

  it('never sent for a day (the worker was away): dead-lettered, and asked again from the kept bid', async () => {
    await goLow()
    await giveBack()
    await inside(() => db().outboundSyncQueue.updateMany({ where: { syncStatus: 'PENDING' }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } }))
    await drain()
    expect(await nexus()).toEqual({ ...LOW, stop: 'lifting' })
    await later()
    await giveBack(); await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual(FREE)
  })

  it('a restart between Nexus\'s own copy and the queue: the copy alone is no proof, so the bid is sent', async () => {
    await goLow()
    await inside(async () => {
      await db().campaign.update({ where: { id: 'c' }, data: { bidsGiveBackAt: new Date(), bidsGiveBackBy: RANK } })
      await db().adTarget.update({ where: { id: 't1' }, data: { bidCents: 35 } })
    })
    await giveBack(); await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual(FREE)
  })
})

describe('going low', () => {
  it('a restart half-way down leaves a marked stop with every lowered bid remembered; the next give-back returns them', async () => {
    world.endsAt = 'adTarget.findMany'
    await expect(inside(() => stops.suppressCampaignBids('c', { actor: RANK, reason: 'night' }))).rejects.toThrow('process ended')
    expect((await nexus()).stop).toBe('on')
    await giveBack(); await drain()
    expect(await nexus()).toEqual(FREE)
    expect(atAmazon()).toEqual(FULL)
  })

  it('refused: Nexus does not say low while Amazon serves the full bid', async () => {
    world.gate = () => denied('connection')
    await goLow()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual({ stop: 'on', by: RANK, g: [40, 40], t1: [35, 35], t2: [60, 60] })
  })

  it('Amazon busy: the low bids keep asking too, and land', async () => {
    world.fail = 'HTTP 503 service unavailable'
    await goLow()
    for (let i = 0; i < 4; i++) { await later(0); await drain() }
    expect(atAmazon()).toEqual(FULL)
    world.fail = null
    await later(0); await drain()
    expect(atAmazon()).toEqual(FLOORED)
    expect(await nexus()).toEqual(LOW)
  })
})

describe('two things at once', () => {
  it('a new stop while the bids are on their way back wins, whichever write lands first, and keeps the bid before', async () => {
    await goLow()
    await giveBack()
    await inside(() => stops.suppressCampaignBids('c', { actor: 'automation:budget-manager-cron', reason: 'cap reached' }))
    expect(await nexus()).toEqual({ ...LOW, by: 'automation:budget-manager-cron' })
    await drain()
    expect(atAmazon()).toEqual(FLOORED)
    expect(await nexus()).toEqual({ ...LOW, by: 'automation:budget-manager-cron' })
    await inside(() => stops.restoreCampaignBids('c', { actor: 'automation:budget-manager-cron' })); await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toEqual(FREE)
  })

  it('low and back both waiting, the way back refused: Nexus shows the full bid Amazon still holds', async () => {
    await inside(() => stops.suppressCampaignBids('c', { actor: RANK, reason: 'night' }))
    await giveBack()
    world.gate = HALTED
    await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toMatchObject({ g: [40, 40], t1: [35, 35], t2: [60, 60] })
    world.gate = () => OPEN
    await giveBack(); await drain()
    expect(await nexus()).toEqual(FREE)
  })

  it('a bid set while its give-back waits is the bid that comes back, also when the way back is refused', async () => {
    await goLow()
    await giveBack()
    await inside(() => updateAdTargetWithSync({ adTargetId: 't1', patch: { bidCents: 30 }, actor: 'automation:auto-bid', applyImmediately: true }))
    world.gate = HALTED
    await drain()
    expect((await nexus()).t1).toEqual([2, 30])
    world.gate = () => OPEN
    await giveBack(); await drain()
    expect(world.amazon.get('X-t1')).toBe(30)
    expect(await nexus()).toEqual({ ...FREE, t1: [30, null] })
  })

  it('a keyword archived while low does not keep the campaign marked for ever, and keeps what it remembers', async () => {
    await goLow()
    world.gate = HALTED
    await giveBack(); await drain()
    await inside(() => db().adTarget.update({ where: { id: 't2' }, data: { status: 'ARCHIVED' } }))
    world.gate = () => OPEN
    await giveBack(); await drain()
    expect(await nexus()).toEqual({ ...FREE, t2: [2, 60] })
  })
})

describe('an ad group stopped on its own', () => {
  it('refused, then taken: the same rule', async () => {
    const own = async () => inside(async () => { const g = await db().adGroup.findUniqueOrThrow({ where: { id: 'g' } }); return { on: !!g.bidsSuppressedAt, lifting: !!g.bidsGiveBackAt } })
    await inside(() => stops.suppressAdGroupBids('g', { actor: 'automation:budget-manager-cron' })); await drain()
    expect(atAmazon()).toEqual(FLOORED)
    await inside(() => stops.restoreAdGroupBids('g', { actor: 'automation:budget-manager-cron' }))
    world.gate = HALTED
    await drain()
    expect(await own()).toEqual({ on: false, lifting: true })
    expect(await nexus()).toMatchObject({ g: [2, 40], t1: [2, 35], t2: [2, 60] })
    world.gate = () => OPEN
    await inside(() => stops.restoreAdGroupBids('g', { actor: 'automation:budget-manager-cron' })); await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await own()).toEqual({ on: false, lifting: false })
    expect(await nexus()).toEqual(FREE)
  })
})

describe('an hour with a ±% base bid', () => {
  const baseline = () => inside(async () => (await db().adTarget.findUniqueOrThrow({ where: { id: 't1' } })).baseBidFromCents)
  it('its way back refused: the baseline is kept, and the next look gives it back', async () => {
    await inside(() => stops.applyBaseBidDelta('c', -20, { actor: RANK })); await drain()
    expect(world.amazon.get('X-t1')).toBe(28)
    await inside(() => stops.revertBaseBidDelta('c', { actor: RANK }))
    expect(await baseline()).toBe(35)
    world.gate = HALTED
    await drain()
    expect(world.amazon.get('X-t1')).toBe(28)
    expect(await baseline()).toBe(35)
    world.gate = () => OPEN
    await inside(() => stops.revertBaseBidDelta('c', { actor: RANK })); await drain()
    expect(atAmazon()).toEqual(FULL)
    expect(await baseline()).toBeNull()
  })

  it('a change that never started from the stop\'s bid: a bid still held low is left alone', async () => {
    await goLow()
    world.gate = HALTED
    await giveBack(); await drain()
    expect(await inside(() => stops.applyBaseBidDelta('c', 20, { actor: RANK }))).toBe(0)
    expect(await nexus()).toEqual({ ...LOW, stop: 'lifting' })
  })
})

describe('when a kept bid is asked again (pure)', () => {
  const now = new Date('2026-01-10T12:00:00Z')
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000)
  const write = (over: object) => ({ state: 'APPLIED', intendedCents: 35, previousCents: 2, lastError: null, createdAt: ago(5), ...over })
  it('on its way: wait; landed or never left: forget; nothing says Amazon has it: send it', () => {
    expect(giveBackStep({ bid: 35, want: 35, writes: [write({ state: 'PENDING' })], now })).toMatchObject({ do: 'wait' })
    expect(giveBackStep({ bid: 35, want: 35, writes: [write({})], now })).toEqual({ do: 'forget' })
    expect(giveBackStep({ bid: 35, want: 35, writes: [write({ state: 'CANCELLED', intendedCents: 2, previousCents: 35 })], now })).toEqual({ do: 'forget' })
    expect(giveBackStep({ bid: 35, want: 35, writes: [write({ intendedCents: 2, previousCents: 35 })], now })).toEqual({ do: 'write', resync: true })
    expect(giveBackStep({ bid: 2, want: 35, writes: [write({ state: 'PENDING', intendedCents: 2 })], now })).toEqual({ do: 'write', resync: false })
    // Nexus's own copy proves nothing: no write at all, or a re-send of the same bid that was refused.
    expect(giveBackStep({ bid: 35, want: 35, writes: [], now })).toEqual({ do: 'write', resync: true })
    const refusedResend = write({ state: 'CANCELLED', previousCents: 35 })
    expect(giveBackStep({ bid: 35, want: 35, writes: [refusedResend], now })).toEqual({ do: 'write', resync: true })
    expect(giveBackStep({ bid: 35, want: 35, writes: [refusedResend, write({ intendedCents: 2, previousCents: 35 })], now })).toEqual({ do: 'write', resync: true })
    // A call that failed half-way may have reached Amazon.
    expect(giveBackStep({ bid: 35, want: 35, writes: [write({ state: 'FAILED', intendedCents: 2, previousCents: 35, lastError: 'timeout' })], now })).toEqual({ do: 'write', resync: true })
  })
  it('a value Amazon refused waits six hours, a failure half an hour, a sign-in failure too, and a second refusal an hour', () => {
    const failed = (minutes: number, lastError: string) => waitBeforeRetry(35, [write({ state: 'FAILED', lastError, createdAt: ago(minutes) })], now)
    expect(failed(60, 'HTTP 400 invalid bid')).toContain('Amazon did not take it')
    expect(failed(361, 'HTTP 400 invalid bid')).toBeNull()
    expect(failed(29, 'HTTP 503')).not.toBeNull()
    expect(failed(31, 'HTTP 503')).toBeNull()
    expect(failed(31, 'HTTP 401 unauthorized')).toBeNull()
    const refused = (minutes: number) => write({ state: 'CANCELLED', lastError: 'owner_locked: test', createdAt: ago(minutes) })
    expect(waitBeforeRetry(35, [refused(5)], now)).toBeNull()
    expect(waitBeforeRetry(35, [refused(5), refused(20)], now)).toContain('refused 2 times')
    // Another value is another question.
    expect(waitBeforeRetry(30, [refused(5), refused(20)], now)).toBeNull()
  })
})
