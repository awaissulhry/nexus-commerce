import { randomUUID } from 'node:crypto'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { CommandCaller } from '../../core/command'
import { ApiError } from '../../core/errors'
import { PICTURE_TURN_WAIT_MS } from '../../modules/product/images/bytes'
import { createGateway } from '../gateway/gateway'
import { GatewayLimits, WAIT_LANE_SHARE } from '../gateway/limits'
import type { SecretsService } from '../secrets/envelope'
import { testRedis, type TestRedis } from '../outbox/testing'
import { readStoredFile } from './files'
import type { FileStoreAdapter } from './port'
import { fileStorage } from './store'

/**
 * PR-13 (the video helpers at 3231b090ce: on the office Products list one picture, a different one each time, answered 503 "The file
 * store does not answer now" after ~950 ms). The cause, on the local Redis under this file's own prefix with the real gateway, the
 * real file storage and readStoredFile: the store account's bucket (10 at once, then 60 a minute) is empty after ten pictures; the
 * next ones each waited for "the next token" — ALL for the same one, ~950 ms — woke together, and all but one were refused (503).
 * Now a read books its own turn and waits for it: every picture is read, never faster than the bucket allows; a turn further away
 * than the read may wait is refused at once; after its wait a read asks the kill switch and the circuit again.
 *
 * PR-18 (review of #3335): a read that may wait longer than the gateway's 2 s (a picture) queues in the account's WAIT LANE (⅔ of its
 * burst and rate) and takes the account's token when its turn comes, so the account's other reads keep the rest — on #3335 fifty
 * pictures booked the account's one bucket ~40 s deep and every other call on it was refused meanwhile. A read refused after its
 * wait gives its turn back when nobody took one after it; the trial call of a half-open circuit never waits for its turn.
 *
 * The clock is the test's: it stands still while any read is running and jumps to the next wake when every read is asleep or done,
 * so the turns are exact whatever the machine's load. No database: the caller's client answers the account and keeps the ledger.
 */

const TENANT = newId()
const ACCOUNT = newId()
const SYSTEM_ACTOR = '00000000-0000-7000-8000-000000000000'
const START = Date.parse('2026-12-20T21:00:00.000Z')

let redis: TestRedis
let connection: Redis
let nowMs = START
let sleepers: { at: number; wake: () => void }[] = []
let naps: number[] = []
let reads: { key: string; at: number }[] = []
let ledger: { operation: string; status: string; reason: string | null }[] = []
const account = {
  id: ACCOUNT,
  tenantId: TENANT,
  companyId: null,
  provider: 'R2',
  mode: 'FAKE',
  status: 'ACTIVE' as 'ACTIVE' | 'PAUSED' | 'DISABLED',
  settings: {},
  credentialsSecretId: null,
  rateLimitPerMinute: 60,
  rateLimitBurst: 10,
  callTimeoutMs: 10_000,
  circuitFailureThreshold: 5,
  circuitCooldownSeconds: 30,
  lastOkAt: null,
  lastErrorAt: null,
}

const client = {
  integrationAccount: { findUnique: async () => ({ ...account }), updateMany: async () => ({ count: 1 }) },
  integrationCall: {
    create: async ({ data }: { data: { id: string; operation: string; status: string; reason: string | null } }) => {
      ledger.push({ operation: data.operation, status: data.status, reason: data.reason })
      return { id: data.id }
    },
  },
}
const caller = {
  factoryContext: { audience: 'system', tenantId: TENANT, actorId: SYSTEM_ACTOR, grants: [], requestId: newId() },
  withClient: (work: (given: typeof client) => Promise<unknown>) => work(client),
} as unknown as CommandCaller

const refused = async (): Promise<never> => {
  throw new Error('not used here')
}
const adapter: FileStoreAdapter = {
  read: async (_call, key) => {
    reads.push({ key, at: nowMs })
    return Buffer.from(key)
  },
  presignUpload: refused,
  presignDownload: refused,
  head: refused,
  put: refused,
  remove: refused,
}

function runtime() {
  const gateway = createGateway({
    environment: 'test',
    redis: connection,
    prefix: redis.prefix,
    secrets: {} as SecretsService,
    clock: { now: () => new Date(nowMs) },
    sleep: (ms) => {
      naps.push(ms)
      return new Promise<void>((wake) => sleepers.push({ at: nowMs + ms, wake }))
    },
    log: { info() {}, warn() {}, error() {} },
  })
  return { storage: fileStorage(gateway, { r2: adapter, local: adapter }) }
}

const pictureKey = () => `t/${TENANT}/tenant/2026/${randomUUID()}`

type Outcome = { ok: true; bytes: Buffer } | { ok: false; error: unknown }

/**
 * Runs the reads to their end on the test's clock: while none is running (each asleep or done) the clock jumps to the next wake and
 * wakes the reads due then; `beforeJump` runs first (to pause the account, open the circuit, …).
 */
async function settle(started: Promise<Buffer>[], beforeJump: () => Promise<void> | void = () => {}): Promise<Outcome[]> {
  let done = 0
  const outcomes = started.map((read) =>
    read.then(
      (bytes): Outcome => ({ ok: true, bytes }),
      (error: unknown): Outcome => ({ ok: false, error }),
    ).finally(() => {
      done++
    }),
  )
  for (let turn = 0; done < started.length; turn++) {
    if (turn > 5_000) throw new Error('the reads never settled')
    await new Promise((resolve) => setTimeout(resolve, 2))
    if (done + sleepers.length !== started.length || sleepers.length === 0) continue
    await beforeJump()
    const next = Math.min(...sleepers.map((sleeper) => sleeper.at))
    nowMs = Math.max(nowMs, next)
    const due = sleepers.filter((sleeper) => sleeper.at <= nowMs)
    sleepers = sleepers.filter((sleeper) => sleeper.at > nowMs)
    for (const sleeper of due) sleeper.wake()
  }
  return Promise.all(outcomes)
}

const readAll = (count: number, options?: { maxRateWaitMs?: number }) => {
  const files = runtime()
  return Array.from({ length: count }, () => readStoredFile(files, caller, { storeAccountId: ACCOUNT, storageKey: pictureKey() }, 1024, options))
}
const offsets = () => reads.map((read) => read.at - START).sort((a, b) => a - b)
const isNotReady = (outcome: Outcome) => !outcome.ok && outcome.error instanceof ApiError && outcome.error.code === 'not_ready'
/** A read that starts at `atMs` on the test's clock (asleep until then). */
const readAt = (atMs: number, key: string, options?: { maxRateWaitMs?: number }) => {
  const files = runtime()
  return new Promise<void>((wake) => sleepers.push({ at: atMs, wake })).then(() => readStoredFile(files, caller, { storeAccountId: ACCOUNT, storageKey: key }, 1024, options))
}
/** The account's rate holds: in every window [a, b] the store is read at most burst + rate × (b − a) times. */
function breaksTheRate(times: readonly number[], burst: number, perMinute: number): string | null {
  const sorted = [...times].sort((a, b) => a - b)
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i; j < sorted.length; j++) {
      if (j - i + 1 > burst + (perMinute / 60_000) * (sorted[j]! - sorted[i]!) + 1e-9) return `${j - i + 1} reads between ${sorted[i]! - START} and ${sorted[j]! - START} ms`
    }
  }
  return null
}
const accountKeys = () => [`${redis.prefix}:gateway:rate:${ACCOUNT}`, `${redis.prefix}:gateway:rate:${ACCOUNT}:wait`]

beforeAll(() => {
  redis = testRedis()
  connection = redis.connect()
})

afterAll(async () => {
  await redis?.cleanup()
})

beforeEach(async () => {
  // A fresh bucket and circuit for each test (the account's keys under this file's prefix), and the clock back at the start.
  await connection.del(...accountKeys(), `${redis.prefix}:gateway:circuit:${ACCOUNT}`, `${redis.prefix}:gateway:probe:${ACCOUNT}`)
  nowMs = START
  sleepers = []
  naps = []
  reads = []
  ledger = []
  account.status = 'ACTIVE'
})

describe('PR-13: many pictures at once from one file store account', () => {
  it('twelve at once (10 at once, then 60 a minute; the gateway’s 2 s wait): every one is read, each in its own turn — on main one answered 503', async () => {
    const outcomes = await settle(readAll(12))
    expect(outcomes.filter((outcome) => !outcome.ok).map((outcome) => (isNotReady(outcome) ? '503 not_ready' : String((outcome as { error: unknown }).error)))).toEqual([])
    // The account's rate holds: ten at once, then one a second.
    const at = offsets()
    expect(at.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 0))
    expect(at[10]).toBeGreaterThanOrEqual(1_000)
    expect(at[11]! - at[10]!).toBeGreaterThanOrEqual(1_000)
    expect(ledger.map((row) => row.status)).toEqual(Array.from({ length: 12 }, () => 'SUCCEEDED'))
  }, 30_000)

  it('a turn further away than the read may wait books nothing: refused at once (503 in words), the lane keeps its share of the rate', async () => {
    // PR-18: 5 s is longer than the gateway's 2 s: the wait lane (6 of the 10 at once, then one every 1.5 s).
    const outcomes = await settle(readAll(20, { maxRateWaitMs: 5_000 }))
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(10)
    expect(outcomes.filter(isNotReady)).toHaveLength(10)
    // Six at once, then the four booked turns 1.5 s apart; the refused reads never reached the store.
    expect(offsets()).toEqual([...Array.from({ length: 6 }, () => 0), 500, 2_000, 3_500, 5_000])
    expect(ledger.filter((row) => row.status === 'REFUSED').map((row) => row.reason)).toEqual(Array.from({ length: 10 }, () => 'rate_limited'))
  }, 30_000)

  it('a picture waits up to PICTURE_TURN_WAIT_MS: a page of 50 new pictures is read whole, one every 1.5 s after the first six', async () => {
    const outcomes = await settle(readAll(50, { maxRateWaitMs: PICTURE_TURN_WAIT_MS }))
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true)
    const at = offsets()
    expect(at).toHaveLength(50)
    for (let index = 7; index < 50; index++) expect(at[index]! - at[index - 1]!).toBeGreaterThanOrEqual(1_500)
    expect(at[49]).toBeLessThanOrEqual(PICTURE_TURN_WAIT_MS)
    expect(breaksTheRate(reads.map((read) => read.at), 10 * WAIT_LANE_SHARE, 60 * WAIT_LANE_SHARE)).toBeNull()
  }, 30_000)

  it('PR-18 #1 (review of #3335): fifty pictures at once, then another read at 1, 10, 20, 30 and 38 s with the gateway’s 2 s — each is read at once (on #3335: 503 until ~39 s); the account’s rate holds over all of them', async () => {
    const others = new Map([1_000, 10_000, 20_000, 30_000, 38_000].map((ms) => [pictureKey(), ms]))
    const outcomes = await settle([...readAll(50, { maxRateWaitMs: PICTURE_TURN_WAIT_MS }), ...[...others].map(([key, ms]) => readAt(START + ms, key))])
    expect(outcomes.filter((outcome) => !outcome.ok).map((outcome) => (isNotReady(outcome) ? '503 not_ready' : String((outcome as { error: unknown }).error)))).toEqual([])
    expect(reads.filter((read) => others.has(read.key)).map((read) => read.at - START - others.get(read.key)!)).toEqual([0, 0, 0, 0, 0])
    expect(breaksTheRate(reads.map((read) => read.at), 10, 60)).toBeNull()
  }, 30_000)

  it('after its wait a read asks the kill switch again: paused meanwhile, it is refused and the store is not read', async () => {
    const outcomes = await settle(readAll(11), () => {
      account.status = 'PAUSED'
    })
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(10)
    expect(outcomes.filter(isNotReady)).toHaveLength(1)
    expect(reads).toHaveLength(10)
    expect(ledger.at(-1)).toMatchObject({ operation: 'files.read', status: 'REFUSED', reason: 'account_paused' })
  }, 30_000)

  it('after its wait a read asks the circuit again: opened meanwhile, it is refused and the store is not read', async () => {
    const outcomes = await settle(readAll(11), async () => {
      await new GatewayLimits(connection, redis.prefix).failed(account, nowMs, true)
    })
    expect(outcomes.filter(isNotReady)).toHaveLength(1)
    expect(reads).toHaveLength(10)
    expect(ledger.at(-1)).toMatchObject({ operation: 'files.read', status: 'REFUSED', reason: 'circuit_open' })
  }, 30_000)

  it('PR-18 #2: refused after its wait (the kill switch), a read gives its turn back when nobody took one after it — the next read has it (on #3335 it stayed spent)', async () => {
    const outcomes = await settle(readAll(11), () => {
      account.status = 'PAUSED'
    })
    expect(outcomes.filter(isNotReady)).toHaveLength(1)
    account.status = 'ACTIVE'
    expect(nowMs - START).toBe(1_000)
    const [next] = await settle(readAll(1, { maxRateWaitMs: 0 }))
    expect(next!.ok).toBe(true)
  }, 30_000)

  it('PR-18 #2: a turn another read booked after stays spent (the rate holds: nobody runs beside that later turn)', async () => {
    let jumps = 0
    const outcomes = await settle(readAll(12), () => {
      jumps++
      account.status = jumps === 1 ? 'PAUSED' : 'ACTIVE'
    })
    expect(outcomes.map((outcome) => outcome.ok)).toEqual([...Array.from({ length: 10 }, () => true), false, true])
    expect(nowMs - START).toBe(2_000)
    const [next] = await settle(readAll(1, { maxRateWaitMs: 0 }))
    expect(isNotReady(next!)).toBe(true)
    expect(breaksTheRate(reads.map((read) => read.at), 10, 60)).toBeNull()
  }, 30_000)

  it('PR-18 #2: a picture refused after its wait in the lane (paused meanwhile) never took the account’s token: the other reads keep all of theirs', async () => {
    const outcomes = await settle(readAll(7, { maxRateWaitMs: PICTURE_TURN_WAIT_MS }), () => {
      account.status = 'PAUSED'
    })
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(6)
    expect(outcomes.filter(isNotReady)).toHaveLength(1)
    expect(ledger.at(-1)).toMatchObject({ operation: 'files.read', status: 'REFUSED', reason: 'account_paused' })
    account.status = 'ACTIVE'
    // t = 0.5 s: 10 − the six pictures + 0.5 s of refill = 4.5 tokens: four reads that may not wait are served, a fifth is not.
    const after = await settle(readAll(5, { maxRateWaitMs: 0 }))
    expect(after.map((outcome) => outcome.ok)).toEqual([true, true, true, true, false])
  }, 30_000)

  it('PR-18 #3: the trial call of a half-open circuit never waits for its turn (it would sleep holding the claim); refused, the next call is the trial', async () => {
    const limits = new GatewayLimits(connection, redis.prefix)
    await limits.failed(account, nowMs, true)
    nowMs += account.circuitCooldownSeconds * 1000
    // The account's bucket is empty when the trial comes.
    for (let index = 0; index < 10; index++) await limits.take(account, nowMs, 0)
    const [trial] = await settle(readAll(1, { maxRateWaitMs: PICTURE_TURN_WAIT_MS }))
    expect(naps).toEqual([])
    expect(isNotReady(trial!)).toBe(true)
    expect(reads).toEqual([])
    expect(ledger.at(-1)).toMatchObject({ operation: 'files.read', status: 'REFUSED', reason: 'rate_limited' })
    expect(await connection.exists(`${redis.prefix}:gateway:probe:${ACCOUNT}`)).toBe(0)
    // A second later a token is there: the next read is the trial, reaches the store and closes the circuit.
    nowMs += 1_000
    const [next] = await settle(readAll(1))
    expect(next!.ok).toBe(true)
    expect(await connection.exists(`${redis.prefix}:gateway:circuit:${ACCOUNT}`)).toBe(0)
  }, 30_000)
})
