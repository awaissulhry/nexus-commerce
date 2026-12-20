import { randomUUID } from 'node:crypto'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { CommandCaller } from '../../core/command'
import { ApiError } from '../../core/errors'
import { PICTURE_TURN_WAIT_MS } from '../../modules/product/images/bytes'
import { createGateway } from '../gateway/gateway'
import { GatewayLimits } from '../gateway/limits'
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
    sleep: (ms) => new Promise<void>((wake) => sleepers.push({ at: nowMs + ms, wake })),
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

beforeAll(() => {
  redis = testRedis()
  connection = redis.connect()
})

afterAll(async () => {
  await redis?.cleanup()
})

beforeEach(async () => {
  // A fresh bucket and circuit for each test (the account's keys under this file's prefix), and the clock back at the start.
  await connection.del(`${redis.prefix}:gateway:rate:${ACCOUNT}`, `${redis.prefix}:gateway:circuit:${ACCOUNT}`, `${redis.prefix}:gateway:probe:${ACCOUNT}`)
  nowMs = START
  sleepers = []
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

  it('a turn further away than the read may wait books nothing: refused at once (503 in words), the queue keeps the rate', async () => {
    const outcomes = await settle(readAll(20, { maxRateWaitMs: 5_000 }))
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(15)
    expect(outcomes.filter(isNotReady)).toHaveLength(5)
    // Ten at once, then the five booked turns one second apart; the refused reads never reached the store.
    expect(offsets()).toEqual([...Array.from({ length: 10 }, () => 0), 1_000, 2_000, 3_000, 4_000, 5_000])
    expect(ledger.filter((row) => row.status === 'REFUSED').map((row) => row.reason)).toEqual(Array.from({ length: 5 }, () => 'rate_limited'))
  }, 30_000)

  it('a picture waits up to PICTURE_TURN_WAIT_MS: a page of 50 new pictures is read whole, one a second after the first ten', async () => {
    const outcomes = await settle(readAll(50, { maxRateWaitMs: PICTURE_TURN_WAIT_MS }))
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true)
    const at = offsets()
    expect(at).toHaveLength(50)
    for (let index = 10; index < 50; index++) expect(at[index]! - at[index - 1]!).toBeGreaterThanOrEqual(1_000)
    expect(at[49]).toBeLessThanOrEqual(PICTURE_TURN_WAIT_MS)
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
})
