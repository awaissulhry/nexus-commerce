import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { defineCron, runTick } from '../../../core/cron'
import { heard, recordedCron, runNowCron, runNowListKey, runRequested, type CronRunSettings, type RunNowRequest } from '../../../core/cron-runs'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { activeTenants } from '../../outbox/system'
import { testRedis, type TestRedis } from '../../outbox/testing'
import { useHealthRedis } from './redis'
import { jobsWatchClock, watchJobs } from './watch'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BACKUP_NOTE, UPDATE_NOTE, readBackupNote, readUpdateNote, useNotesFolder } from '../../local/server-notes'
import { useOwnServer } from '../../local/own-server'
import { ensureBuiltInRules } from '../../alerts/built-in'
import { callerFor, COMMAND_SETTINGS } from '../../../core/command'
import { systemContext } from '../../outbox/system'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts' // fx-7

/**
 * Jobs and integrations on the local stack (B-W2b-415; PLT-221), with the app's real routes and the local Redis under this
 * file's own prefix: every recorded tick writes one run per active tenant (a doubled tick none), a failed tick its error,
 * audited with its event; the page reads last run, result, next run, failures in 7 days and its state; Run now puts one
 * request on the scheduler's list (held jobs refused in words, Redis down 503), and the poller runs it once for the asking
 * tenant only, recorded RUN_NOW with who asked.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let settings: CronRunSettings
const tenantA = newId()
const tenantB = newId()
const user = newId()

const grant = (permissions: Grant['permissions']): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const SESSIONS: Record<string, SessionContext> = {
  admin: { audience: 'office', tenantId: tenantA, actorId: user, grants: [grant(['security.view', 'security.jobs.run'])] },
  viewer: { audience: 'office', tenantId: tenantA, actorId: user, grants: [grant(['security.view'])] },
  nobody: { audience: 'office', tenantId: tenantA, actorId: user, grants: [grant(['audit.read'])] },
}
const LOG = { info() {}, warn() {}, error() {} }
const call = (session: string, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session }, ...(payload === undefined ? {} : { payload: payload as object }) })
const admin = async (sql: string, params: unknown[] = []) => (await db.admin.query(sql, params)).rows as Array<Record<string, unknown>>

type JobView = { key: string; state: string; failures7d: number; runs7d: number; waiting: number | null; lastRun: { status: string; error: string | null } | null; nextRunAt: string | null; runNow: { held: string | null } }
const jobsOf = async (session = 'admin') => (await call(session, 'GET', '/admin/jobs')).json() as { jobs: JobView[]; canRun: boolean; outbox: { waiting: number; dead: number }; waitingKnown: boolean }
const jobOf = async (key: string, session = 'admin') => (await jobsOf(session)).jobs.find((job) => job.key === key)!

beforeAll(async () => {
  db = await migratedDatabase('admin_jobs')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 6 } })
  redis = testRedis()
  connection = redis.connect()
  useHealthRedis({ redis: connection, prefix: redis.prefix })
  settings = { database, redis: connection, prefix: redis.prefix, log: LOG, ranOn: 'scheduler-test:1' }
  for (const [tenantId, slug] of [
    [tenantA, 'jb-a'],
    [tenantB, 'jb-b'],
  ] as const) {
    await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenantId, slug])
  }
  await admin(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, locale) VALUES ($1, $2, 'ada@example.com', 'Ada Esempio', 'ACTIVE', 'en')`, [user, tenantA])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 120_000)

afterAll(async () => {
  useHealthRedis(undefined)
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
}, 60_000)

// fx-7: the file's first database work (two tenants' runs written and finished), past vitest's 5 s on GitHub's 2-core runner; no
// assertion changed.
describe('every cron writes its run', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('writes one run per active tenant and tick, SUCCEEDED; the same tick again writes none', async () => {
    let ran = 0
    const job = recordedCron(defineCron({ name: 'outbox.lag', schedule: '* * * * *', run: async () => void ran++ }), settings)
    const tick = new Date(Math.floor(Date.now() / 60_000) * 60_000 - 60_000)
    await job.run({ name: 'outbox.lag', scheduledAt: tick })
    await job.run({ name: 'outbox.lag', scheduledAt: tick })
    expect(ran).toBe(2)
    const rows = await admin(`SELECT "tenantId", status, trigger, key, "ranOn" FROM "CronRun" WHERE "jobKey" = 'outbox.lag' ORDER BY "tenantId"`)
    expect(rows).toHaveLength(2)
    expect(new Set(rows.map((row) => row.tenantId))).toEqual(new Set([tenantA, tenantB]))
    expect(rows.every((row) => row.status === 'SUCCEEDED' && row.trigger === 'SCHEDULE' && row.ranOn === 'scheduler-test:1' && row.key === `outbox.lag@${tick.getTime() / 1000}`)).toBe(true)
  })

  it('a failed tick keeps its error in one message, audited with jobs.run_finished, and still throws', async () => {
    const job = recordedCron(
      defineCron({
        name: 'invoicing.sdiPoll',
        schedule: '*/5 * * * *',
        run: async () => {
          throw new Error('the database did not answer in time (made up)')
        },
      }),
      settings,
    )
    await expect(job.run({ name: 'invoicing.sdiPoll', scheduledAt: new Date(Date.now() - 30_000) })).rejects.toThrow('did not answer')
    const [row] = await admin(`SELECT id, status, error FROM "CronRun" WHERE "jobKey" = 'invoicing.sdiPoll' AND "tenantId" = $1`, [tenantA])
    expect(row).toMatchObject({ status: 'FAILED', error: "Error: it stopped before its end. The server's log says more." })
    const [audit] = await admin(`SELECT action FROM "AuditLog" WHERE "recordId" = $1`, [row!.id])
    expect(audit!.action).toBe('jobs.runFailed')
    const [emitted] = await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'jobs.run_finished' AND subject = $1`, [row!.id])
    expect(emitted!.payload).toEqual({ runId: row!.id, jobKey: 'invoicing.sdiPoll', trigger: 'SCHEDULE', status: 'FAILED' })
  })
})

describe('GET /admin/jobs', () => {
  it('lists every job with its last run, result, next run, failures and state; the tenant only', async () => {
    const answer = await jobsOf()
    expect(answer.canRun).toBe(true)
    expect(answer.waitingKnown).toBe(true)
    expect(answer.jobs.length).toBeGreaterThan(40)
    expect(answer.jobs.find((job) => job.key === 'outbox.lag')).toMatchObject({ state: 'ok', runs7d: 1, failures7d: 0, lastRun: { status: 'SUCCEEDED' } })
    expect(answer.jobs.find((job) => job.key === 'invoicing.sdiPoll')).toMatchObject({ state: 'failing', failures7d: 1, lastRun: { status: 'FAILED', error: "Error: it stopped before its end. The server's log says more." } })
    expect(answer.jobs.find((job) => job.key === 'compliance.certificateExpiry')).toMatchObject({ state: 'never', lastRun: null, runNow: { held: null } })
    expect(answer.jobs.find((job) => job.key === 'notifications.digest')?.runNow.held).toBe('SCHEDULE_ONLY')
    expect(answer.jobs.find((job) => job.key === 'currency.ecbDaily')?.runNow.held).toBe('SWITCHED_OFF')
    expect(answer.jobs.every((job) => job.nextRunAt !== null)).toBe(true)
    expect((await jobsOf('viewer')).canRun).toBe(false)
    expect((await call('nobody', 'GET', '/admin/jobs')).statusCode).toBe(403)
  })

  it('lists a job runs newest first, page by page', async () => {
    const first = (await call('viewer', 'GET', '/admin/jobs/outbox.lag/runs?limit=1')).json() as { runs: Array<{ id: string; trigger: string; byPerson: boolean }>; nextBefore: string | null }
    expect(first.runs).toHaveLength(1)
    expect(first.runs[0]).toMatchObject({ trigger: 'SCHEDULE', byPerson: false })
    expect(first.nextBefore).toBeNull()
    expect((await call('viewer', 'GET', '/admin/jobs/no.suchJob/runs')).statusCode).toBe(404)
  })
})

describe('Run now', () => {
  it('asks once on the scheduler list (audited, jobs.run_requested); a second ask, a held job or no right is refused in words', async () => {
    const asked = await call('admin', 'POST', '/admin/jobs/compliance.certificateExpiry/run', {})
    expect(asked.statusCode).toBe(200)
    const listed = await connection.lrange(runNowListKey(redis.prefix), 0, -1)
    expect(listed).toHaveLength(1)
    expect(JSON.parse(listed[0]!)).toMatchObject({ tenantId: tenantA, jobKey: 'compliance.certificateExpiry', requestedById: user })
    expect(await jobOf('compliance.certificateExpiry')).toMatchObject({ waiting: 1, runNow: { held: 'ASKED' } })
    expect((await call('admin', 'POST', '/admin/jobs/compliance.certificateExpiry/run', {})).statusCode).toBe(409)
    const schedule = await call('admin', 'POST', '/admin/jobs/notifications.digest/run', {})
    expect(schedule.statusCode).toBe(409)
    expect((schedule.json() as { error: { message: string } }).error.message).toMatch(/runs only on its schedule/)
    expect((await call('admin', 'POST', '/admin/jobs/currency.ecbDaily/run', {})).statusCode).toBe(409)
    expect((await call('admin', 'POST', '/admin/jobs/no.suchJob/run', {})).statusCode).toBe(404)
    expect((await call('viewer', 'POST', '/admin/jobs/outbox.lag/run', {})).statusCode).toBe(403)
    const [audit] = await admin(`SELECT after FROM "AuditLog" WHERE action = 'jobs.runNow' AND "tenantId" = $1`, [tenantA])
    expect(audit!.after).toMatchObject({ jobKey: 'compliance.certificateExpiry' })
  })

  it('the poller runs it once in the cluster for the asking tenant only, recorded RUN_NOW with who asked', async () => {
    const seen: string[][] = []
    const job = defineCron({ name: 'compliance.certificateExpiry', schedule: '20 0 * * *', run: async () => void seen.push(await activeTenants(database)) })
    await runNowCron([job], settings).run({ name: 'jobs.runNow', scheduledAt: new Date() })
    expect(seen).toEqual([[tenantA]])
    expect(await connection.llen(runNowListKey(redis.prefix))).toBe(0)
    const rows = await admin(`SELECT id, "tenantId", trigger, status, "requestedById" FROM "CronRun" WHERE "jobKey" = 'compliance.certificateExpiry'`)
    expect(rows).toEqual([expect.objectContaining({ tenantId: tenantA, trigger: 'RUN_NOW', status: 'SUCCEEDED', requestedById: user })])
    const [emitted] = await admin(`SELECT payload FROM "OutboxEvent" WHERE type = 'jobs.run_finished' AND subject = $1`, [rows[0]!.id])
    expect(emitted!.payload).toMatchObject({ trigger: 'RUN_NOW', status: 'SUCCEEDED' })
    expect(await jobOf('compliance.certificateExpiry')).toMatchObject({ waiting: 0, runNow: { held: null }, lastRun: { status: 'SUCCEEDED' } })
    // A second delivery of the same request is not a second run.
    const [audit] = await admin(`SELECT after FROM "AuditLog" WHERE action = 'jobs.runNow' AND "tenantId" = $1`, [tenantA])
    const request: RunNowRequest = { tenantId: tenantA, jobKey: 'compliance.certificateExpiry', requestId: (audit!.after as { requestId: string }).requestId, requestedById: user, askedAt: new Date().toISOString() }
    expect(await runRequested([job], request, settings)).toBe('taken')
    expect(seen).toHaveLength(1)
  })

  it('a Run now that fails is recorded FAILED with its error; Redis down asks nothing (503)', async () => {
    const job = defineCron({
      name: 'outbox.lag',
      schedule: '* * * * *',
      run: async () => {
        throw new Error('no connection (made up)')
      },
    })
    const outcome = await runRequested([job], { tenantId: tenantA, jobKey: 'outbox.lag', requestId: newId(), requestedById: user, askedAt: new Date().toISOString() }, settings)
    expect(outcome).toBe('failed')
    const [row] = await admin(`SELECT status, error FROM "CronRun" WHERE "jobKey" = 'outbox.lag' AND trigger = 'RUN_NOW'`)
    expect(row).toEqual({ status: 'FAILED', error: 'Error: no connection (made up)' })
    useHealthRedis({ redis: { lrange: async () => Promise.reject(new Error('down')) } as unknown as Redis, prefix: redis.prefix })
    try {
      const down = await call('admin', 'POST', '/admin/jobs/outbox.lag/run', {})
      expect(down.statusCode).toBe(503)
      expect((await jobsOf()).waitingKnown).toBe(false)
    } finally {
      useHealthRedis({ redis: connection, prefix: redis.prefix })
    }
  })
})

describe('a job that goes on past what it could not do', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const KEY = 'purchasing.chaseReminders'
  const log = heard(LOG)
  let broken = true
  const job = () =>
    recordedCron(
      defineCron({
        name: KEY,
        schedule: '30 9 * * *',
        run: async () => {
          if (broken) log.error({ err: Object.assign(new Error('no such address ada@example.com'), { name: 'SmtpError' }), tenantId: tenantA }, 'a chase reminder could not be sent')
        },
      }),
      settings,
    )
  /** One tick, so many minutes ago; the run's own times are set back too (the clock of a test does not wait). */
  const tick = async (minutesAgo: number) => {
    const at = new Date(Math.floor(Date.now() / 1000) * 1000 - minutesAgo * 60_000)
    await job().run({ name: KEY, scheduledAt: at })
    await db.admin.query('ALTER TABLE "CronRun" DISABLE TRIGGER USER')
    await admin(`UPDATE "CronRun" SET "startedAt" = $1, "finishedAt" = $1 WHERE key = $2`, [at, `${KEY}@${at.getTime() / 1000}`])
    await db.admin.query('ALTER TABLE "CronRun" ENABLE TRIGGER USER')
  }
  const statuses = async (tenant: string) => (await admin(`SELECT status FROM "CronRun" WHERE "jobKey" = $1 AND "tenantId" = $2 ORDER BY "scheduledAt"`, [KEY, tenant])).map((row) => row.status)
  const alerts = () => admin(`SELECT "tenantId", state::text AS state, "dedupeKey", "recordLabel", facts FROM "Alert" WHERE "ruleKind" = 'JOB_FAILING' ORDER BY "raisedAt"`)
  const events = async () => Number((await admin(`SELECT count(*) AS n FROM "OutboxEvent" WHERE type = 'jobs.run_finished' AND payload->>'jobKey' = $1`, [KEY]))[0]!.n)

  beforeAll(async () => {
    // The jobs of the tests above are no matter here.
    await db.admin.query('ALTER TABLE "CronRun" DISABLE TRIGGER USER')
    await db.admin.query('DELETE FROM "CronRun"')
    await db.admin.query('ALTER TABLE "CronRun" ENABLE TRIGGER USER')
    for (const tenantId of [tenantA, tenantB]) await ensureBuiltInRules(callerFor(database, systemContext(tenantId, 'test')), COMMAND_SETTINGS)
  })

  it('is a failed run of the business it names, and of no other, in words that name nobody', async () => {
    await tick(40)
    expect(await statuses(tenantA)).toEqual(['FAILED'])
    expect(await statuses(tenantB)).toEqual(['SUCCEEDED'])
    const [row] = await admin(`SELECT error FROM "CronRun" WHERE "jobKey" = $1 AND status = 'FAILED'`, [KEY])
    expect(row!.error).toBe('Not done: 1\n1× a chase reminder could not be sent · SmtpError')
    const shown = (await jobOf(KEY)) as unknown as Record<string, unknown>
    expect(shown).toMatchObject({ state: 'failing', lastGoodAt: null, failsInRow: 1, lastFailure: { whole: false, count: 1, cause: 'AWAY' } })
  })

  it('one bad night of a job of the night tells the Owner, once; a failure that goes on is one turn for the log', async () => {
    expect(await watchJobs({ database, log: LOG })).toEqual({ raised: 1, cleared: 0 })
    await tick(30)
    await tick(20)
    expect(await statuses(tenantA)).toEqual(['FAILED', 'FAILED', 'FAILED'])
    expect(await events()).toBe(1)
    expect(await watchJobs({ database, log: LOG })).toEqual({ raised: 0, cleared: 0 })
    const [alert] = await alerts()
    expect(alert).toMatchObject({ tenantId: tenantA, state: 'OPEN', dedupeKey: `JOB_FAILING:${tenantA}:MAIL`, recordLabel: 'Nexus', facts: { topic: 'MAIL', jobs: KEY, late: 0 } })
    const [rule] = await admin(`SELECT r."recipientRoleId", r.enabled FROM "AlertRule" r WHERE r."ruleKind" = 'JOB_FAILING' AND r."tenantId" = $1`, [tenantA])
    expect(rule!.enabled).toBe(true)
  })

  it('goes by itself when the job runs again, and the page is told that it turned', async () => {
    broken = false
    await tick(10)
    expect(await events()).toBe(2)
    expect(await watchJobs({ database, log: LOG })).toEqual({ raised: 0, cleared: 1 })
    expect((await alerts()).map((row) => row.state)).toEqual(['RESOLVED'])
    const shown = (await jobOf(KEY)) as unknown as Record<string, unknown>
    expect(shown).toMatchObject({ state: 'ok', failsInRow: 0, lastFailure: { cause: 'AWAY' } })
    expect(shown.lastGoodAt).not.toBeNull()
  })

  it('a scheduler that stands still is noticed from outside: a job late by twice its time', async () => {
    await db.admin.query('ALTER TABLE "CronRun" DISABLE TRIGGER USER')
    await admin(`UPDATE "CronRun" SET "scheduledAt" = "scheduledAt" - interval '3 days', "startedAt" = "startedAt" - interval '3 days', "finishedAt" = "finishedAt" - interval '3 days' WHERE "jobKey" = $1 AND "tenantId" = $2`, [KEY, tenantB])
    await db.admin.query('ALTER TABLE "CronRun" ENABLE TRIGGER USER')
    expect(await watchJobs({ database, log: LOG })).toEqual({ raised: 1, cleared: 0 })
    expect((await alerts()).filter((row) => row.tenantId === tenantB)).toEqual([expect.objectContaining({ state: 'OPEN', facts: expect.objectContaining({ late: 1 }) })])
  })

  it('a Run now that could not do all of its work says so too', async () => {
    broken = true
    const outcome = await runRequested([defineCron({ name: KEY, schedule: '30 9 * * *', run: async () => log.error({ err: new Error('x'), tenantId: tenantA }, 'a chase reminder could not be sent') })], { tenantId: tenantA, jobKey: KEY, requestId: newId(), requestedById: user, askedAt: new Date().toISOString() }, settings)
    expect(outcome).toBe('failed')
  })

  it('the watch runs when Redis stands still: it asks for no claim, and the other jobs run no tick then', async () => {
    const silent = { set: () => Promise.reject(new Error('Connection is closed.')) } as unknown as Redis
    const settings = { redis: silent, prefix: 'made-up', log: LOG }
    expect(await runTick(jobsWatchClock({ database, log: LOG }), new Date(), settings)).toBe('ran')
    expect(await runTick(defineCron({ name: 'made.up', schedule: '* * * * *', run: async () => {} }), new Date(), settings)).toBe('no_lock')
  })
})

describe('the nightly copy, by the note of the server’s script', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  let folder: string
  const hours = (n: number) => `${new Date(Date.now() - n * 3_600_000).toISOString().slice(0, 19)}Z`
  const leave = (note: unknown) => writeFile(join(folder, BACKUP_NOTE), typeof note === 'string' ? note : JSON.stringify(note))
  const note = (over: object) => ({ version: 1, setUpAt: hours(900), finishedAt: hours(8), bytes: 5_000_000, copies: 1, copiesDone: 1, copiedAt: hours(8), checkedAt: null, damaged: false, ...over })
  const open = async () => (await admin(`SELECT "tenantId" FROM "Alert" WHERE "dedupeKey" LIKE 'JOB_FAILING:%:BACKUP' AND state <> 'RESOLVED'`)).length

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'backup-note-'))
    await mkdir(join(folder, 'backup'))
    useNotesFolder(folder)
    useOwnServer(true)
  })
  afterAll(async () => {
    useNotesFolder(undefined)
    useOwnServer(undefined)
    await rm(folder, { recursive: true })
  })

  it('no note, or one that cannot be read, rings nobody: an older script leaves none', async () => {
    expect(await readBackupNote()).toBeNull()
    await leave('{"version":1,')
    expect(await readBackupNote()).toBeNull()
    await watchJobs({ database, log: LOG })
    expect(await open()).toBe(0)
  })

  it('no copy for a day and a half, or none that left the machine: the Owner of each business is told, until one is made', async () => {
    await leave(note({}))
    await watchJobs({ database, log: LOG })
    expect(await open()).toBe(0)
    await leave(note({ finishedAt: hours(50) }))
    await watchJobs({ database, log: LOG })
    expect(await open()).toBe(2)
    await leave(note({}))
    await watchJobs({ database, log: LOG })
    expect(await open()).toBe(0)
  })

  it('an update that did not go in: the Owner of each business is told with the numbers, until one goes in', async () => {
    const stopped = async () => admin(`SELECT facts FROM "Alert" WHERE "dedupeKey" LIKE 'JOB_FAILING:%:UPDATE' AND state <> 'RESOLVED'`)
    await mkdir(join(folder, 'auto'))
    const auto = (trouble: object | null) => writeFile(join(folder, UPDATE_NOTE), JSON.stringify({ version: 1, lookedAt: hours(0), on: true, build: 'sha-0123456789', runsSince: hours(90), trouble }))
    await auto({ code: 'DISK', build: 'sha-fedcba9876', since: hours(1), free: 8, need: 9 })
    await watchJobs({ database, log: LOG })
    expect((await stopped()).map((row) => row.facts)).toEqual([0, 1].map(() => expect.objectContaining({ topic: 'UPDATE', code: 'DISK', free: 8, need: 9 })))
    await auto(null)
    expect(await readUpdateNote()).toMatchObject({ build: '0123456789', trouble: null })
    await watchJobs({ database, log: LOG })
    expect(await stopped()).toEqual([])
  })

  it('is read on an own server only', async () => {
    useOwnServer(false)
    expect(await readBackupNote()).toBeNull()
    useOwnServer(true)
    expect(await readBackupNote()).toMatchObject({ bytes: 5_000_000, copies: 1 })
  })
})
