import { randomUUID } from 'node:crypto'
import type { Redis } from 'ioredis'

/**
 * The gateway's per-account limits in Redis (feature PLT-195), shared by every API, worker and scheduler replica, all
 * under the process's queue prefix (FACTORY_QUEUE_PREFIX: the local Redis is shared by every worktree):
 *
 *   <prefix>:gateway:rate:<accountId>      a token bucket: `rateLimitBurst` tokens, refilled at `rateLimitPerMinute`;
 *                                          one token per call. Out of tokens, a call that may wait BOOKS the next free
 *                                          token (PR-13: the bucket goes below zero, so the next caller's turn is one
 *                                          token later): calls wait in the order they came, each for its own turn, and
 *                                          never run faster than the bucket allows. A turn further away than the call may
 *                                          wait books nothing: the call is refused at once with that wait.
 *   <prefix>:gateway:rate:<accountId>:wait the WAIT LANE (PR-18): a call that may wait longer than the gateway's own wait (a
 *                                          picture a browser draws: up to PICTURE_TURN_WAIT_MS) books its turn HERE, in a
 *                                          bucket of WAIT_LANE_SHARE (⅔) of the account's burst and rate, never in the
 *                                          account's bucket. When that turn comes it takes the account's token like any
 *                                          other call (waiting no longer than the gateway's own wait). So the account's
 *                                          bucket gives the long-wait calls at most ⅔ of its burst and rate, the other
 *                                          third always stays for every other call (an upload's check, a label, a PDF:
 *                                          2 s each), and the provider never sees more than the account's rate: every call
 *                                          still takes its token from the account's bucket. Before, a page of 50 new
 *                                          pictures booked the account's bucket ~40 s deep and every other call on the
 *                                          account was refused meanwhile.
 *   <prefix>:gateway:circuit:<accountId>   the circuit breaker: failed calls in a row; at `circuitFailureThreshold`
 *                                          the circuit opens for `circuitCooldownSeconds` (calls are refused without
 *                                          reaching the provider). Then ONE trial call is let through
 *                                          (<prefix>:gateway:probe:<accountId>, SET NX): success closes the circuit,
 *                                          failure opens it again for another cool-down.
 *
 * Each step is one Lua script, so replicas never race. Times are the gateway clock's milliseconds (tests move it).
 * Keys expire on their own (a day after the last use), so an account that is no longer called leaves nothing behind.
 */

export interface AccountLimits {
  readonly id: string
  readonly rateLimitPerMinute: number
  readonly rateLimitBurst: number
  readonly circuitFailureThreshold: number
  readonly circuitCooldownSeconds: number
}

const DAY_MS = 24 * 60 * 60 * 1000

/** PR-18: the share of the account's burst and rate the wait lane holds; the rest always stays for every other call. */
export const WAIT_LANE_SHARE = 2 / 3

/**
 * A bucket in a Lua script: `tokens` (below zero while turns are booked), `at` (the last refill) and `seq` (PR-18: how many turns
 * were ever taken from it, so a turn given back can tell whether anybody took one after it). Full precision (%.17g): the lane's
 * burst and rate are fractions.
 */
const BUCKET = `
local function readBucket(key, now, capacity, rate)
  local data = redis.call('HMGET', key, 'tokens', 'at', 'seq')
  local tokens = tonumber(data[1])
  local at = tonumber(data[2])
  local seq = tonumber(data[3]) or 0
  if tokens == nil or at == nil then
    tokens = capacity
    at = now
  end
  if now > at then
    tokens = math.min(capacity, tokens + (now - at) * rate)
    at = now
  end
  return tokens, at, seq
end
-- Milliseconds until the bucket holds one token. The lane's burst and rate are fractions: a hair of float error (a millionth of a
-- millisecond) is not a millisecond more.
local function turnIn(tokens, rate)
  return math.max(0, math.ceil((1 - tokens) / rate - 1e-6))
end
local function writeBucket(key, tokens, at, seq, ttl)
  redis.call('HSET', key, 'tokens', string.format('%.17g', tokens), 'at', string.format('%.17g', at), 'seq', tostring(seq))
  redis.call('PEXPIRE', key, ttl)
end
`

/** The account's bucket: a token now, or the next free turn booked when it comes within ARGV[5] ms. */
const TAKE = `${BUCKET}
local now = tonumber(ARGV[1])
local capacity = tonumber(ARGV[2])
local rate = tonumber(ARGV[3])
local tokens, at, seq = readBucket(KEYS[1], now, capacity, rate)
local allowed = 0
local wait = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  wait = turnIn(tokens, rate)
  if wait <= tonumber(ARGV[5]) then
    tokens = tokens - 1
    allowed = 1
  end
end
if allowed == 1 then
  seq = seq + 1
end
writeBucket(KEYS[1], tokens, at, seq, ARGV[4])
return {allowed, wait, seq}
`

/**
 * PR-18, the wait lane (KEYS[1]) and the account's bucket (KEYS[2]). A turn in the lane now: the call takes the account's token as
 * any call would (now, or booked within ARGV[8] ms; else refused and nothing is taken). No turn in the lane now: the call books the
 * lane's next free turn when it comes within ARGV[7] ms, and takes the account's token when that turn comes (gateway step 6).
 */
const TAKE_IN_WAIT_LANE = `${BUCKET}
local now = tonumber(ARGV[1])
local laneCapacity = tonumber(ARGV[2])
local laneRate = tonumber(ARGV[3])
local capacity = tonumber(ARGV[4])
local rate = tonumber(ARGV[5])
local lane, laneAt, laneSeq = readBucket(KEYS[1], now, laneCapacity, laneRate)
local tokens, at, seq = readBucket(KEYS[2], now, capacity, rate)
local result
if lane >= 1 then
  local wait = 0
  if tokens < 1 then
    wait = turnIn(tokens, rate)
  end
  if wait <= tonumber(ARGV[8]) then
    lane = lane - 1
    laneSeq = laneSeq + 1
    tokens = tokens - 1
    seq = seq + 1
    result = {1, wait, 1, laneSeq, seq}
  else
    result = {0, wait, 0, 0, 0}
  end
else
  local wait = turnIn(lane, laneRate)
  if wait <= tonumber(ARGV[7]) then
    lane = lane - 1
    laneSeq = laneSeq + 1
    result = {1, wait, 0, laneSeq, 0}
  else
    result = {0, wait, 0, 0, 0}
  end
end
writeBucket(KEYS[1], lane, laneAt, laneSeq, ARGV[6])
writeBucket(KEYS[2], tokens, at, seq, ARGV[6])
return result
`

/**
 * PR-18: a turn the call never used goes back ONLY when nobody took a turn from the bucket after it (`seq` unchanged): the bucket is
 * then exactly what it would be had the call never asked, so the rate holds exactly. A later turn was booked counting this one; giving
 * it back then would let a new call run beside that later turn, so the turn stays spent (availability only).
 */
const GIVE_BACK = `${BUCKET}
local now = tonumber(ARGV[1])
local capacity = tonumber(ARGV[2])
local tokens, at, seq = readBucket(KEYS[1], now, capacity, tonumber(ARGV[3]))
if seq ~= tonumber(ARGV[5]) then
  return 0
end
writeBucket(KEYS[1], math.min(capacity, tokens + 1), at, seq + 1, ARGV[4])
return 1
`

const CHECK = `
local now = tonumber(ARGV[1])
local openUntil = tonumber(redis.call('HGET', KEYS[1], 'openUntil') or '0')
if openUntil == 0 then
  return {1, 0, 0}
end
if now < openUntil then
  return {0, 0, openUntil - now}
end
if redis.call('SET', KEYS[2], ARGV[3], 'NX', 'PX', ARGV[2]) then
  return {1, 1, 0}
end
return {0, 0, tonumber(ARGV[2])}
`

/** PR-18: the trial's claim, given back only by the call that holds it (the key may have expired and been claimed by another). */
const RELEASE_PROBE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`

const FAILURE = `
local now = tonumber(ARGV[1])
local failures = redis.call('HINCRBY', KEYS[1], 'failures', 1)
local opened = 0
if ARGV[4] == '1' or failures >= tonumber(ARGV[2]) then
  redis.call('HSET', KEYS[1], 'openUntil', tostring(now + tonumber(ARGV[3])))
  opened = 1
end
redis.call('DEL', KEYS[2])
redis.call('PEXPIRE', KEYS[1], ARGV[5])
return {failures, opened}
`

/** A turn a call took: from the account's bucket or its wait lane, the bucket's `seq` after the take (for giveBack). */
export interface Turn {
  readonly bucket: 'account' | 'wait'
  readonly seq: number
}

export interface Take {
  readonly allowed: boolean
  /**
   * Allowed: milliseconds the call waits for its booked turn before it goes on (0: a token was there). Not allowed: milliseconds
   * until the next turn, which was further away than the call may wait (nothing was booked).
   */
  readonly waitMs: number
  /** The turns taken (none when not allowed). */
  readonly turns: readonly Turn[]
  /** PR-18, the wait lane: the call booked its turn in the lane, and takes the account's token (take) when that turn comes. */
  readonly accountTurnLater: boolean
}

export interface CircuitCheck {
  readonly allowed: boolean
  /** This call is the one trial call of a half-open circuit. */
  readonly probe: boolean
  /** The trial's claim (probe only): releaseProbe gives it back. */
  readonly claim: string | null
  /** When not allowed: milliseconds until a call may try again. */
  readonly retryAfterMs: number
}

export class GatewayLimits {
  constructor(
    private readonly redis: Redis,
    private readonly prefix: string,
  ) {}

  private key(kind: 'rate' | 'circuit' | 'probe', accountId: string): string {
    return `${this.prefix}:gateway:${kind}:${accountId}`
  }

  private bucketKey(bucket: Turn['bucket'], accountId: string): string {
    return bucket === 'wait' ? `${this.key('rate', accountId)}:wait` : this.key('rate', accountId)
  }

  /** The account's bucket (burst, tokens per millisecond) and its wait lane's (WAIT_LANE_SHARE of both). */
  private static sizes(account: AccountLimits): { capacity: number; perMs: number; laneCapacity: number; lanePerMs: number } {
    const capacity = Math.max(1, account.rateLimitBurst)
    const perMs = Math.max(1, account.rateLimitPerMinute) / 60_000
    return { capacity, perMs, laneCapacity: capacity * WAIT_LANE_SHARE, lanePerMs: perMs * WAIT_LANE_SHARE }
  }

  /**
   * Takes one token from the account's bucket, or books the next free one when it comes within `maxWaitMs` (the call then waits
   * `waitMs` before it is sent). 0 books nothing: a token now, or a refusal.
   */
  async take(account: AccountLimits, nowMs: number, maxWaitMs = 0): Promise<Take> {
    const { capacity, perMs } = GatewayLimits.sizes(account)
    const [allowed, wait, seq] = (await this.redis.eval(TAKE, 1, this.key('rate', account.id), nowMs, capacity, perMs, DAY_MS, Math.max(0, Math.floor(maxWaitMs)))) as [
      number,
      number,
      number,
    ]
    return allowed === 1
      ? { allowed: true, waitMs: Math.max(0, wait), turns: [{ bucket: 'account', seq: Number(seq) }], accountTurnLater: false }
      : { allowed: false, waitMs: Math.max(1, wait), turns: [], accountTurnLater: false }
  }

  /**
   * PR-18: a call that may wait up to `maxWaitMs` (longer than the gateway's own wait) takes its turn in the account's wait lane.
   * A turn there now: the account's token too, now or booked within `accountWaitMs` (`accountTurnLater` false). Else the lane's next
   * free turn is booked when it comes within `maxWaitMs`; the call waits `waitMs`, then takes the account's token (`accountTurnLater`).
   */
  async takeInWaitLane(account: AccountLimits, nowMs: number, maxWaitMs: number, accountWaitMs: number): Promise<Take> {
    const { capacity, perMs, laneCapacity, lanePerMs } = GatewayLimits.sizes(account)
    const [allowed, wait, accountTaken, laneSeq, seq] = (await this.redis.eval(
      TAKE_IN_WAIT_LANE,
      2,
      this.bucketKey('wait', account.id),
      this.bucketKey('account', account.id),
      nowMs,
      laneCapacity,
      lanePerMs,
      capacity,
      perMs,
      DAY_MS,
      Math.max(0, Math.floor(maxWaitMs)),
      Math.max(0, Math.floor(Math.min(maxWaitMs, accountWaitMs))),
    )) as [number, number, number, number, number]
    if (allowed !== 1) return { allowed: false, waitMs: Math.max(1, wait), turns: [], accountTurnLater: false }
    const lane: Turn = { bucket: 'wait', seq: Number(laneSeq) }
    return accountTaken === 1
      ? { allowed: true, waitMs: Math.max(0, wait), turns: [lane, { bucket: 'account', seq: Number(seq) }], accountTurnLater: false }
      : { allowed: true, waitMs: Math.max(0, wait), turns: [lane], accountTurnLater: true }
  }

  /**
   * PR-18: gives back a turn the call took and never used (refused after its wait: the kill switch, the circuit), when nobody took a
   * turn from that bucket after it — the bucket is then as if the call had never asked. True when it went back.
   */
  async giveBack(account: AccountLimits, turn: Turn, nowMs: number): Promise<boolean> {
    const { capacity, perMs, laneCapacity, lanePerMs } = GatewayLimits.sizes(account)
    const wait = turn.bucket === 'wait'
    const given = await this.redis.eval(GIVE_BACK, 1, this.bucketKey(turn.bucket, account.id), nowMs, wait ? laneCapacity : capacity, wait ? lanePerMs : perMs, DAY_MS, turn.seq)
    return Number(given) === 1
  }

  /** May the account be called now? An open circuit refuses; after its cool-down one trial call passes. */
  async check(account: AccountLimits, nowMs: number): Promise<CircuitCheck> {
    const cooldownMs = Math.max(1, account.circuitCooldownSeconds) * 1000
    const claim = randomUUID()
    const [allowed, probe, retryAfter] = (await this.redis.eval(CHECK, 2, this.key('circuit', account.id), this.key('probe', account.id), nowMs, cooldownMs, claim)) as [
      number,
      number,
      number,
    ]
    return { allowed: allowed === 1, probe: probe === 1, claim: probe === 1 ? claim : null, retryAfterMs: Number(retryAfter) }
  }

  /** PR-18: the trial call never reached the provider (refused by the rate limit): its claim goes back, the next call may be the trial. */
  async releaseProbe(account: AccountLimits, claim: string): Promise<void> {
    await this.redis.eval(RELEASE_PROBE, 1, this.key('probe', account.id), claim)
  }

  /** A call reached the provider and it answered (any answer but a server error or a rate limit): the circuit closes. */
  async succeeded(account: AccountLimits): Promise<void> {
    await this.redis.del(this.key('circuit', account.id), this.key('probe', account.id))
  }

  /** A call failed (timeout, network, 5xx, 429): one more in a row; at the threshold, or a failed trial, it opens. */
  async failed(account: AccountLimits, nowMs: number, probe: boolean): Promise<{ failures: number; opened: boolean }> {
    const cooldownMs = Math.max(1, account.circuitCooldownSeconds) * 1000
    const [failures, opened] = (await this.redis.eval(
      FAILURE,
      2,
      this.key('circuit', account.id),
      this.key('probe', account.id),
      nowMs,
      Math.max(1, account.circuitFailureThreshold),
      cooldownMs,
      probe ? '1' : '0',
      cooldownMs + DAY_MS,
    )) as [number, number]
    return { failures, opened: opened === 1 }
  }
}
