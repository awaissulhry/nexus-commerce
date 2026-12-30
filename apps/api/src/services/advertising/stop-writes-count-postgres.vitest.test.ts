/**
 * The brake sees which writes are a stop's, on a real PostgreSQL with business profiles ON, as the login of the live server and started as its clock starts it:
 * the count is a raw query, and one that sees no rows would leave the old fault without a word (stop-writes-count.ts). Each business is judged by its own
 * writes. Runs with NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs). Made-up names and amounts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { queueMock } from '../../test-support/low-bid-world.js'
import { DAY, amazonMock, bidsOf, cost, limitOf, openAccount } from '../../test-support/limit-pause-world.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
const clockwork = vi.hoisted(() => ({ ticks: [] as Array<() => Promise<unknown>> }))
vi.mock('node-cron', () => ({ default: { schedule: (_when: string, tick: () => Promise<unknown>) => { clockwork.ticks.push(tick); return { stop() {} } }, validate: () => true } }))
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js'); let live: object | null = null
  return { default: new Proxy({}, { get: (_t, key) => Reflect.get((live ??= contextualDatabase(database.client as never)), key) }) }
})
vi.mock('../../lib/queue.js', () => ({ ...queueMock(), redis: { connection: { status: 'ready', eval: async () => 1 } } }))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-sync-integrity.service.js', () => ({ runSyncIntegrityCheck: async () => undefined }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), engineLockHeld: async () => ({ held: false }), withEngineLock: async (_w: string, _e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))

const { startAnomalyGuardCron } = await import('../../jobs/ads-sync.job.js'), { runBudgetEnforceOnce } = await import('../../jobs/ad-budget-enforce.job.js'), { firstStopWrites } = await import('./stop-writes-count.js'), { openEngineGuard } = await import('./ads-engine-guard.js'), { setAutonomy } = await import('./ads-automation-state.service.js')
type Db = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const TWO = 'stop_count_two', BUDGET = 'automation:budget-manager-cron', db = () => database.client as unknown as Db, HOUR = 60 * 60_000
const as = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const rows = (business: string, n: number, minutesAgo: number, stopBid?: 'low' | 'back') => as(business, () => db().advertisingActionLog.createMany({ data: Array.from({ length: n }, (_, i) => ({ userId: BUDGET, actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', entityId: `x${i}`, payloadBefore: { bidCents: 40 }, payloadAfter: { bidCents: 2, ...(stopBid ? { stopBid } : {}) }, amazonResponseStatus: 'SUCCESS', createdAt: new Date(Date.now() - minutesAgo * 60_000) })) }))
const halts = async () => Promise.all([LEGACY_WORKSPACE_ID, TWO].map((id) => as(id, async () => ((await db().adsAutomationState.findFirst()) as { haltReason: string | null } | null)?.haltReason ?? null)))

describe.skipIf(!concurrentDatabaseUrl())('the brake and the writes of a stop (real PostgreSQL, two businesses)', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    for (const [k, v] of Object.entries({ NEXUS_WORKSPACES_ENABLED: '1', NEXUS_AMAZON_ADS_MODE: 'live', NEXUS_ENABLE_AMAZON_ADS_CRON: '1', NEXUS_BUDGET_ENFORCE_APPLY: '1' })) vi.stubEnv(k, v)
    database = await concurrentDatabase()
    for (const id of [LEGACY_WORKSPACE_ID, TWO]) await database.pool.query('INSERT INTO "Workspace" (id,name,status,"createdByUserId","creationKey","updatedAt") VALUES ($1,$1,\'active\',\'test\',$1,now()) ON CONFLICT DO NOTHING', [id])
    startAnomalyGuardCron()
  }, 180_000)
  afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await database?.close() }, 60_000)
  beforeEach(async () => { for (const id of [LEGACY_WORKSPACE_ID, TWO]) await as(id, async () => { await db().advertisingActionLog.deleteMany({}); await db().adsAutomationState.deleteMany({}); await setAutonomy('AUTO', 'user:kim') }) })
  /** The clock starts the brake: it looks in both businesses, whatever it finds. */
  const tick = async () => {
    const each = (work: () => Promise<unknown>) => Promise.all([LEGACY_WORKSPACE_ID, TWO].map((id) => as(id, work)))
    await each(() => db().adsAutomationState.updateMany({ data: { lastCheckedAt: null } })); expect(clockwork.ticks).toHaveLength(1); await clockwork.ticks[0]!()
    expect(await each(async () => { const s = await db().adsAutomationState.findFirstOrThrow(); return s.lastCheckedAt != null || s.halted })).toEqual([true, true])
  }

  it('🔴 240 first writes of a stop in each business: the brake sees them and halts none; the same bids once more in one of them: only that one halts', async () => {
    await rows(LEGACY_WORKSPACE_ID, 240, 50, 'low'); await rows(TWO, 240, 50, 'low'); await tick(); expect(await halts()).toEqual([null, null])
    await rows(LEGACY_WORKSPACE_ID, 240, 20, 'back'); await tick(); expect(await halts()).toEqual([null, null])
    await rows(LEGACY_WORKSPACE_ID, 240, 1, 'low'); await tick(); expect(await halts()).toEqual([expect.stringMatching(/Budget enforcement made 240 ad changes/), null])
  })
  it('🔴 240 other writes halt their business, and the stop of the other one makes no room for them', async () => { await rows(LEGACY_WORKSPACE_ID, 240, 10); await rows(TWO, 240, 10, 'low'); await tick(); expect(await halts()).toEqual([expect.stringMatching(/240 ad changes/), null]) })
  it('🔴 what the budget guard itself writes at the month limit is told apart, for the brake and for its day', async () => {
    const now = new Date(); await openAccount(db(), now.toISOString())
    await limitOf(db(), now.toISOString().slice(0, 7), 10); await cost(db(), new Date(now.getTime() - DAY), 12); if (now.getUTCDate() === 1) return // yesterday was another month: nothing is over the limit
    await as(LEGACY_WORKSPACE_ID, () => runBudgetEnforceOnce()); const [all, first, today] = await as(LEGACY_WORKSPACE_ID, async () => [await db().advertisingActionLog.count({ where: { userId: BUDGET } }), (await firstStopWrites(new Date(Date.now() - HOUR))).get(BUDGET), (await openEngineGuard('budget-enforce')).report().todayBefore])
    // The two pauses of Sponsored Brands and Display still count for its day.
    expect([all, first, today]).toEqual([4, 4, 2]); expect(bidsOf('sp')).toHaveLength(2); expect(await as(TWO, () => firstStopWrites(new Date(Date.now() - HOUR)))).toEqual(new Map())
  })
})
