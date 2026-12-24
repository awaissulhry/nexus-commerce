/**
 * Engines, a person, the low-bid watch, two workers and the hourly read at the same time, on a real PostgreSQL with more than one connection
 * (PGlite has one, so nothing can overlap there). Whatever the order: a bid from before a stop is never lost, two stops are
 * both kept, and when every owner lifted its stop Amazon holds the bids from before. Amazon is a map that answers after a
 * few milliseconds (test-support/low-bid-world.ts). Runs with NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { HALTED, OPEN, amazonMock, atAmazon, closeWorld, db, dbMock, destinationMock, gateMock, inside, later, nexus, queueMock, resetWorld, world } from '../../test-support/low-bid-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('../outbound-destination.js', (original) => destinationMock(original as never))
vi.mock('./ads-write-gate.js', (original) => gateMock(original as never))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-automation-state.service.js', async (original) => ({ ...(await original<object>()), getAutomationState: async () => ({ autonomy: 'AUTO', halted: false, degraded: false, haltReason: null }) }))

const stops = await import('./ads-bid-suppression.service.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { runLowBidWatch } = await import('./ads-low-bid-watch.service.js')
const { syncKeywordsForAdGroups } = await import('./ads-keyword-list-sync.service.js')

const PLAN = 'automation:rank-defend-s' as const, BUDGET = 'automation:budget-manager-cron' as const, PERSON = 'user:u-1' as const
const FULL = { g: 40, t1: 35, t2: 60 }
type Key = keyof typeof FULL
const drain = () => inside(() => drainAdsSyncOnce(200))
const stop = (actor: typeof PLAN | typeof BUDGET | typeof PERSON) => inside(() => stops.suppressCampaignBids('c', { actor }))
const lift = (actor: typeof PLAN | typeof BUDGET | typeof PERSON) => inside(() => stops.restoreCampaignBids('c', { actor, manual: actor === PERSON }))
const read = () => inside(() => syncKeywordsForAdGroups({ profileId: 'P', region: 'EU', externalAdGroupIds: ['X-g'] } as never))
const watch = () => inside(() => runLowBidWatch())
/** Until nothing waits: a write that lost a race is asked again. */
const settle = async () => { for (let i = 0; i < 4; i++) { await later(0); await drain() } }
const owners = () => inside(async () => {
  const c = await db().campaign.findUniqueOrThrow({ where: { id: 'c' } })
  const holds = await db().bidHold.findMany({ where: { campaignId: 'c', endedAt: null } })
  return [...(c.bidsSuppressedAt && !c.bidsGiveBackAt ? [c.bidsSuppressedBy!] : []), ...holds.map((h) => h.by)].sort()
})
/** Nothing lost: Amazon holds the bid from before, or Nexus remembers it. */
const nothingLost = async (when: string) => {
  const now = await nexus(), amazon = atAmazon()
  for (const k of Object.keys(FULL) as Key[]) {
    const [bid, memory] = now[k] as [number, number | null]
    expect(amazon[k] === FULL[k] || memory === FULL[k], `${when}: ${k} at Amazon ${amazon[k]}, in Nexus ${bid}, remembered ${memory}`).toBe(true)
    expect(bid, `${when}: ${k} in Nexus is what Amazon holds`).toBe(amazon[k])
  }
}

describe.skipIf(!concurrentDatabaseUrl())('a stop and its way back, many hands at once', () => {
  vi.setConfig({ testTimeout: 180_000 })
  beforeAll(async () => { world.database = await concurrentDatabase({ maxConnections: 8 }) }, 180_000)
  afterAll(closeWorld, 60_000)
  beforeEach(async () => { await resetWorld(); world.slowMs = 12 })

  it('two owners stop the campaign at the same moment: both stops are kept, every bid is remembered once', async () => {
    for (let round = 0; round < 8; round++) {
      await Promise.all([stop(PLAN), stop(BUDGET), drain()]); await settle()
      expect(await owners()).toEqual([BUDGET, PLAN])
      expect(await nexus()).toMatchObject({ g: [2, 40], t1: [2, 35], t2: [2, 60] })
      await lift(round % 2 ? PLAN : BUDGET); await settle()
      expect(atAmazon()).toEqual({ g: 2, t1: 2, t2: 2 })
      await lift(round % 2 ? BUDGET : PLAN); await settle()
      expect(atAmazon()).toEqual(FULL)
      expect(await nexus()).toMatchObject({ stop: 'none', g: [40, null], t1: [35, null], t2: [60, null] })
    }
  })

  it('one stops while the other lifts, two workers send, the watch and the hourly read look: nothing is lost in any order, halted or busy in between', async () => {
    // The same rounds every run; what overlaps inside a round is up to the machine.
    let seed = 20_261_224
    const pick = (n: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((seed / 2_147_483_648) * n) }
    const hands = [() => stop(PLAN), () => lift(PLAN), () => stop(BUDGET), () => lift(BUDGET), () => stop(PERSON), () => lift(PERSON), drain, drain, read, watch, watch]
    for (let round = 0; round < 40; round++) {
      // In some rounds ads automation is halted, or Amazon is too busy, while the hands move.
      const trouble = pick(4)
      world.gate = trouble === 0 ? HALTED : () => OPEN
      world.fail = trouble === 1 ? 'HTTP 429 too many requests' : null
      const now = [hands[pick(6)]!, hands[pick(6)]!, hands[pick(hands.length)]!, drain]
      await Promise.all(now.map((hand) => hand()))
      await drain() // what the hands asked for meets the same trouble
      world.gate = () => OPEN; world.fail = null
      await settle()
      await nothingLost(`round ${round}`)
    }
    for (let i = 0; i < 2; i++) {
      await later() // what was refused is old enough to be asked again
      for (const actor of [PLAN, BUDGET, PERSON]) await lift(actor)
      await settle()
    }
    expect(atAmazon()).toEqual(FULL)
    expect(await nexus()).toMatchObject({ stop: 'none', g: [40, null], t1: [35, null], t2: [60, null] })
    expect(await owners()).toEqual([])
  })
})
