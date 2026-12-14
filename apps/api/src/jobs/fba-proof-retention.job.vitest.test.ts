/**
 * FBA v3 FB-14 — the proof store's retention cron.
 *
 *   gate off   NEXUS_ENABLE_FBA_PROOF_RETENTION_CRON unset (or not "1"): nothing is scheduled, a tick deletes nothing.
 *   gate on    a tick deletes the stored file (Cloudinary, the existing helper) of rows past keepUntil only — never a fresh
 *              row, never one a claim holds; the rows stay; one CronRun 'fba-proof-retention' with the counts; a second
 *              tick does nothing.
 *
 * Real SQL (PGlite with the production schema and row-level security); the Cloudinary helper is a spy.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
const cloud = vi.hoisted(() => ({ deleteFromCloudinary: vi.fn(async () => true), uploadBufferToCloudinary: vi.fn(), isCloudinaryConfigured: vi.fn(() => true) }))
vi.mock('../services/cloudinary.service.js', () => cloud)

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const NOW = new Date('2026-12-14T03:40:00.000Z')
const PAST = new Date('2026-12-13T00:00:00.000Z')
const FUTURE = new Date('2028-06-14T00:00:00.000Z')
let job: typeof import('./fba-proof-retention.job.js')

const row = (id: string, keepUntil: Date, extra: Record<string, unknown> = {}) => ({
  id, planId: 'plan-1', kind: 'BOX_PHOTO', storageKey: `fba-proof/k-${id}`, url: `https://files.example.test/${id}`, mime: 'image/jpeg',
  bytes: 1, sha256: id, uploadedBy: 'marco@example.test', keepUntil, ...extra,
})

beforeAll(async () => {
  database = await formulaDatabase()
  job = await import('./fba-proof-retention.job.js')
}, 180_000)
afterAll(async () => {
  vi.unstubAllEnvs()
  await (await import('../lib/cron/clustered.js')).stopScheduledTasks()
  await database?.close()
})
beforeEach(async () => {
  vi.unstubAllEnvs()
  cloud.deleteFromCloudinary.mockClear()
  await inside(async () => {
    await db().fbaProofFile.deleteMany({})
    await db().cronRun.deleteMany({ where: { jobName: 'fba-proof-retention' } })
    await db().fbaProofFile.createMany({ data: [
      row('expired', PAST),
      row('held', PAST, { heldBy: 'claim:c-1', kind: 'CARRIER_PROOF', mime: 'application/pdf' }),
      row('fresh', FUTURE),
    ] })
  })
})

describe('fba proof retention cron', () => {
  it('gate off: nothing is scheduled and a tick deletes nothing', async () => {
    expect(job.fbaProofRetentionCronEnabled({})).toBe(false)
    expect(job.fbaProofRetentionCronEnabled({ NEXUS_ENABLE_FBA_PROOF_RETENTION_CRON: 'true' })).toBe(false)
    expect(job.startFbaProofRetentionCron()).toBe(false)
    expect(await inside(() => job.runFbaProofRetentionOnce(NOW))).toBeNull()
    expect(cloud.deleteFromCloudinary).not.toHaveBeenCalled()
    expect(await inside(() => db().fbaProofFile.count({ where: { purgedAt: { not: null } } }))).toBe(0)
    expect(await inside(() => db().cronRun.count({ where: { jobName: 'fba-proof-retention' } }))).toBe(0)
  })

  it('gate on: only the row past keepUntil that no claim holds loses its file; rows stay; a second tick does nothing', async () => {
    vi.stubEnv('NEXUS_ENABLE_FBA_PROOF_RETENTION_CRON', '1')
    expect(await inside(() => job.runFbaProofRetentionOnce(NOW))).toEqual({ scanned: 1, purged: 1, failed: 0 })
    expect(cloud.deleteFromCloudinary).toHaveBeenCalledTimes(1)
    expect(cloud.deleteFromCloudinary).toHaveBeenCalledWith('fba-proof/k-expired', 'image')

    const rows = await inside(() => db().fbaProofFile.findMany({ orderBy: { id: 'asc' }, select: { id: true, purgedAt: true, url: true, deleteReason: true } }))
    expect(rows).toEqual([
      { id: 'expired', purgedAt: NOW, url: null, deleteReason: 'RETENTION' },
      { id: 'fresh', purgedAt: null, url: 'https://files.example.test/fresh', deleteReason: null },
      { id: 'held', purgedAt: null, url: 'https://files.example.test/held', deleteReason: null },
    ])
    expect(await inside(() => db().cronRun.findMany({ where: { jobName: 'fba-proof-retention' }, select: { status: true, outputSummary: true } }))).toEqual([
      { status: 'SUCCESS', outputSummary: 'scanned=1 purged=1 failed=0' },
    ])

    expect(await inside(() => job.runFbaProofRetentionOnce(NOW))).toEqual({ scanned: 0, purged: 0, failed: 0 })
    expect(cloud.deleteFromCloudinary).toHaveBeenCalledTimes(1)
  })

  it('gate on: the daily schedule is valid and starts once', async () => {
    vi.stubEnv('NEXUS_ENABLE_FBA_PROOF_RETENTION_CRON', '1')
    expect(job.FBA_PROOF_RETENTION_SCHEDULE_DEFAULT).toBe('40 3 * * *')
    expect(job.startFbaProofRetentionCron()).toBe(true)
    expect(job.startFbaProofRetentionCron()).toBe(true)
    expect((await import('../lib/cron/clustered.js')).registeredCronModules()).toContain('jobs/fba-proof-retention.job')
  })
})
