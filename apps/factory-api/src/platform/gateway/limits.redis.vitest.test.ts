import type { Redis } from 'ioredis'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { testRedis, type TestRedis } from '../outbox/testing'
import { GatewayLimits, WAIT_LANE_SHARE, type AccountLimits } from './limits'

/**
 * PR-18 (review of #3335): the account's limits on the local Redis under this file's own prefix, the times are the test's.
 *
 * 1. A page of fifty pictures (a wait of up to a minute and more) booked the account's ONE bucket ~40 s deep, and every other call on
 *    the account (2 s wait: an upload's check, a label, a PDF) was refused until about t=39 s. Now the long waits queue in the
 *    account's wait lane (⅔ of its burst and rate) and take the account's token only when their turn comes: the other calls keep the
 *    rest, and the account's rate still holds exactly over all calls together.
 * 2. A turn the call never used goes back only when nobody took one after it (else the rate would break).
 * 3. The trial call's claim goes back when the trial never reached the provider.
 */

const START = Date.parse('2026-12-21T09:00:00.000Z')
const NORMAL_WAIT_MS = 2_000
const LONG_WAIT_MS = 60_000

let redis: TestRedis
let connection: Redis
let limits: GatewayLimits

const accountOf = (rateLimitBurst: number, rateLimitPerMinute: number): AccountLimits => ({
  id: newId(),
  rateLimitBurst,
  rateLimitPerMinute,
  circuitFailureThreshold: 5,
  circuitCooldownSeconds: 30,
})

type Arrival = { readonly at: number; readonly long: boolean; readonly label?: string }
type Outcome = { readonly arrival: Arrival; readonly sentAt: number | null }

/**
 * Runs arrivals through the limits as the gateway does (step 6), in time order: a normal call takes the account's token (booked
 * within 2 s); a long-wait call takes its turn in the wait lane and, when that turn comes, the account's token (within 2 s and never
 * past its own wait). Returns when each call reaches the provider (null: refused).
 */
async function simulate(account: AccountLimits, arrivals: readonly Arrival[]): Promise<Outcome[]> {
  type Step = { at: number; order: number; arrival: Arrival; turnLeftMs?: number }
  const outcomes = new Map<Arrival, number | null>()
  const steps: Step[] = arrivals.map((arrival, order) => ({ at: arrival.at, order, arrival }))
  let order = arrivals.length
  while (steps.length > 0) {
    steps.sort((a, b) => a.at - b.at || a.order - b.order)
    const step = steps.shift()!
    if (step.turnLeftMs !== undefined) {
      const take = await limits.take(account, step.at, Math.min(NORMAL_WAIT_MS, step.turnLeftMs))
      outcomes.set(step.arrival, take.allowed ? step.at + take.waitMs : null)
    } else if (step.arrival.long) {
      const take = await limits.takeInWaitLane(account, step.at, LONG_WAIT_MS, NORMAL_WAIT_MS)
      if (!take.allowed) outcomes.set(step.arrival, null)
      else if (take.accountTurnLater) steps.push({ at: step.at + take.waitMs, order: order++, arrival: step.arrival, turnLeftMs: LONG_WAIT_MS - take.waitMs })
      else outcomes.set(step.arrival, step.at + take.waitMs)
    } else {
      const take = await limits.take(account, step.at, NORMAL_WAIT_MS)
      outcomes.set(step.arrival, take.allowed ? step.at + take.waitMs : null)
    }
  }
  return arrivals.map((arrival) => ({ arrival, sentAt: outcomes.get(arrival) ?? null }))
}

/** The account's rate holds: in every window [a, b] at most burst + rate × (b − a) calls reach the provider. */
function breaksTheRate(sentAt: readonly number[], burst: number, perMinute: number): string | null {
  const times = [...sentAt].sort((a, b) => a - b)
  for (let i = 0; i < times.length; i++) {
    for (let j = i; j < times.length; j++) {
      const allowed = burst + (perMinute / 60_000) * (times[j]! - times[i]!)
      if (j - i + 1 > allowed + 1e-9) return `${j - i + 1} calls between ${times[i]! - START} and ${times[j]! - START} ms (at most ${allowed.toFixed(2)})`
    }
  }
  return null
}

const sent = (outcomes: readonly Outcome[], long: boolean) => outcomes.filter((outcome) => outcome.arrival.long === long && outcome.sentAt !== null).map((outcome) => outcome.sentAt!)

beforeAll(() => {
  redis = testRedis()
  connection = redis.connect()
  limits = new GatewayLimits(connection, redis.prefix)
})

afterAll(async () => {
  await redis?.cleanup()
})

describe('PR-18 #1: long waits queue in their own lane; every other call keeps its share', () => {
  let account: AccountLimits
  beforeEach(() => {
    account = accountOf(10, 60)
  })

  it('the review’s case: fifty long-wait reads at t=0, then a 2 s caller at 1, 10, 20, 30, 38, 39, 40 s — each is served within its 2 s (on #3335 refused until t=39 s)', async () => {
    const pictures = Array.from({ length: 50 }, (): Arrival => ({ at: START, long: true }))
    const callers = [1_000, 10_000, 20_000, 30_000, 38_000, 39_000, 40_000].map((ms): Arrival => ({ at: START + ms, long: false, label: `t=${ms / 1000}s` }))
    const outcomes = await simulate(account, [...pictures, ...callers])
    const callerWaits = outcomes.filter((outcome) => !outcome.arrival.long).map((outcome) => [outcome.arrival.label, outcome.sentAt === null ? 'REFUSED' : outcome.sentAt - outcome.arrival.at])
    expect(callerWaits).toEqual(callers.map((caller) => [caller.label, 0]))
    // The pictures: ⅔ of the burst at once (6), then one every 1.5 s (⅔ of 60 a minute) for as long as they may wait.
    const pictureTimes = sent(outcomes, true).sort((a, b) => a - b).map((at) => at - START)
    expect(pictureTimes.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0])
    expect(pictureTimes[6]).toBe(500)
    for (let index = 7; index < pictureTimes.length; index++) expect(pictureTimes[index]! - pictureTimes[index - 1]!).toBe(1_500)
    expect(pictureTimes.at(-1)!).toBeLessThanOrEqual(LONG_WAIT_MS)
    // Together they never exceed the account's rate; the pictures alone never exceed the lane's share of it.
    expect(breaksTheRate([...sent(outcomes, true), ...sent(outcomes, false)], 10, 60)).toBeNull()
    expect(breaksTheRate(sent(outcomes, true), 10 * WAIT_LANE_SHARE, 60 * WAIT_LANE_SHARE)).toBeNull()
  })

  it('a burst of other calls next to a full picture queue: everything the account holds beyond the pictures’ share is theirs', async () => {
    const pictures = Array.from({ length: 60 }, (): Arrival => ({ at: START, long: true }))
    const callers = Array.from({ length: 7 }, (_, index): Arrival => ({ at: START + 1_000, long: false, label: `#${index + 1}` }))
    const outcomes = await simulate(account, [...pictures, ...callers])
    const waits = outcomes.filter((outcome) => !outcome.arrival.long).map((outcome) => (outcome.sentAt === null ? null : outcome.sentAt - outcome.arrival.at))
    // 4 tokens are in the account's bucket at t=1 s (10 − 6 pictures at once − the 7th at 0.5 s + 1 s of refill): four go at once, the
    // next two get the next free turns within their 2 s, the seventh would wait longer and is refused (a job retries later).
    expect(waits).toEqual([0, 0, 0, 0, 1_000, 2_000, null])
    expect(breaksTheRate([...sent(outcomes, true), ...sent(outcomes, false)], 10, 60)).toBeNull()
  })

  it('a mixed day (pages of pictures every half minute, other calls all the time): the account’s rate holds exactly, and the other calls within their share are never refused', async () => {
    let seed = 7
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
      return seed / 2_147_483_648
    }
    const arrivals: Arrival[] = []
    for (let page = 0; page < 6; page++) {
      const at = START + page * 30_000 + Math.floor(random() * 5_000)
      for (let index = 0; index < 20 + Math.floor(random() * 30); index++) arrivals.push({ at, long: true })
    }
    // Other calls one every ~4 s on average (15 a minute, inside their third: 20 a minute), never more than two at once.
    for (let at = START; at < START + 180_000; at += 2_000 + Math.floor(random() * 4_000)) {
      arrivals.push({ at, long: false })
      if (random() < 0.2) arrivals.push({ at, long: false })
    }
    const outcomes = await simulate(account, arrivals)
    expect(breaksTheRate([...sent(outcomes, true), ...sent(outcomes, false)], 10, 60)).toBeNull()
    expect(outcomes.filter((outcome) => !outcome.arrival.long && outcome.sentAt === null)).toEqual([])
    expect(sent(outcomes, true).length).toBeGreaterThan(100)
  })

  it('an idle account: other calls still have the whole bucket (ten at once, then one a second), as before', async () => {
    const outcomes = await simulate(
      account,
      Array.from({ length: 12 }, (): Arrival => ({ at: START, long: false })),
    )
    expect(outcomes.map((outcome) => (outcome.sentAt === null ? null : outcome.sentAt - START))).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1_000, 2_000])
  })
})

describe('PR-18 #2: a turn never used goes back only when nobody took one after it', () => {
  it('given back: the bucket is as if the call had never asked', async () => {
    const account = accountOf(1, 60)
    expect((await limits.take(account, START, 0)).allowed).toBe(true)
    const queued = await limits.take(account, START, NORMAL_WAIT_MS)
    expect(queued).toMatchObject({ allowed: true, waitMs: 1_000 })
    // Refused after its wait (the kill switch): its turn goes back.
    expect(await limits.giveBack(account, queued.turns[0]!, START + 1_000)).toBe(true)
    expect((await limits.take(account, START + 1_000, 0)).allowed).toBe(true)
    expect((await limits.take(account, START + 1_000, 0)).allowed).toBe(false)
  })

  it('kept spent when a later call booked a turn after it: else a new call would run beside that later turn (burst 1: two at once)', async () => {
    const account = accountOf(1, 60)
    await limits.take(account, START, 0)
    const first = await limits.take(account, START, NORMAL_WAIT_MS)
    const second = await limits.take(account, START, NORMAL_WAIT_MS)
    expect([first.waitMs, second.waitMs]).toEqual([1_000, 2_000])
    expect(await limits.giveBack(account, first.turns[0]!, START + 1_000)).toBe(false)
    // At t=2 s the second's booked turn is the only token: nobody else may run beside it.
    expect((await limits.take(account, START + 2_000, 0)).allowed).toBe(false)
    // A turn goes back once.
    expect(await limits.giveBack(account, second.turns[0]!, START + 2_000)).toBe(true)
    expect(await limits.giveBack(account, second.turns[0]!, START + 2_000)).toBe(false)
  })

  it('a turn in the wait lane goes back the same way; the account’s bucket was never touched by it', async () => {
    // Burst 3: the lane holds 2 at once, then one every 1.5 s.
    const account = accountOf(3, 60)
    for (let index = 0; index < 2; index++) {
      expect(await limits.takeInWaitLane(account, START, LONG_WAIT_MS, NORMAL_WAIT_MS)).toMatchObject({ allowed: true, waitMs: 0, accountTurnLater: false })
    }
    const queued = await limits.takeInWaitLane(account, START, LONG_WAIT_MS, NORMAL_WAIT_MS)
    expect(queued).toMatchObject({ allowed: true, waitMs: 1_500, accountTurnLater: true })
    expect(queued.turns.map((turn) => turn.bucket)).toEqual(['wait'])
    expect(await limits.giveBack(account, queued.turns[0]!, START + 1_500)).toBe(true)
    // The lane is as if the queued picture had never asked (−1 + 1.5 s × 40 a minute + 1 = 1): one picture at once, not two.
    expect((await limits.takeInWaitLane(account, START + 1_500, 0, 0)).allowed).toBe(true)
    expect((await limits.takeInWaitLane(account, START + 1_500, 0, 0)).allowed).toBe(false)
    // The account's bucket was never touched by the queued picture: 3 − the three pictures sent + 1.5 s of refill = 1.5.
    expect((await limits.take(account, START + 1_500, 0)).allowed).toBe(true)
    expect((await limits.take(account, START + 1_500, 0)).allowed).toBe(false)
  })
})

describe('PR-18 #3: the trial call’s claim', () => {
  it('goes back when the trial never reached the provider, and only by the call that holds it', async () => {
    const account = accountOf(10, 60)
    await limits.failed(account, START, true)
    const trial = await limits.check(account, START + 30_000)
    expect(trial).toMatchObject({ allowed: true, probe: true })
    expect(await limits.check(account, START + 30_000)).toMatchObject({ allowed: false, probe: false })
    await limits.releaseProbe(account, 'someone-else')
    expect(await limits.check(account, START + 30_000)).toMatchObject({ allowed: false })
    await limits.releaseProbe(account, trial.claim!)
    expect(await limits.check(account, START + 30_000)).toMatchObject({ allowed: true, probe: true })
  })
})
