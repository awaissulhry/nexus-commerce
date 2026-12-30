/**
 * The pause at the month limit on a real PostgreSQL with business profiles ON, where many looks, sends and presses really run at the same moment: each
 * campaign is paused once and switched on once, a person's press wins, and one business never touches another (limit-pause.service.ts). Made-up names.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { inside, queueMock } from '../../test-support/low-bid-world.js'
import { DAY, HOUR, MINUTE, amazonMock, askedOf, at, clock, cost, limitOf, openAccount, pass, shop, states } from '../../test-support/limit-pause-world.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, key) => Reflect.get(database.client, key) }) }))
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), engineLockHeld: async () => ({ held: false }), withEngineLock: async (_w: string, _e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))

const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js'), { runBudgetEnforceOnce } = await import('../../jobs/ad-budget-enforce.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js')
const { bringBack, lookAtLimitPauses } = await import('./limit-pause.service.js'), { limitPauseSwitch } = await import('./limit-pause.js')
type Db = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const db = () => database.client as unknown as Db, TWO = 'limit_pause_two', KIM = 'user:kim' as const, PAUSED2 = ['PAUSED', 'PAUSED'], ON2 = ['ENABLED', 'ENABLED']
const send = () => inside(() => drainAdsSyncOnce(200)), all = (...what: Array<() => Promise<unknown>>) => Promise.all(what.map((w) => inside(w)))
const settle = async () => { for (let i = 0; i < 3; i++) { await send(); pass(10 * MINUTE); await inside(() => runLowBidWatchOnce()) } }
const notes = (campaignId: string) => inside(() => db().adsLimitPause.findMany({ where: { campaignId }, orderBy: { pausedAt: 'asc' } })) as Promise<Array<{ endedWhy: string | null; backWhy: string | null }>>

describe.skipIf(!concurrentDatabaseUrl())('the pause at the month limit (real PostgreSQL)', { timeout: 120_000 }, () => {
  beforeAll(async () => {
    for (const [k, v] of Object.entries({ NEXUS_WORKSPACES_ENABLED: '1', NEXUS_AMAZON_ADS_MODE: 'live', NEXUS_ENABLE_AMAZON_ADS_CRON: '1', NEXUS_BUDGET_ENFORCE_APPLY: '1' })) vi.stubEnv(k, v)
    database = await concurrentDatabase()
    for (const id of [LEGACY_WORKSPACE_ID, TWO]) await database.pool.query('INSERT INTO "Workspace" (id,name,status,"createdByUserId","creationKey","updatedAt") VALUES ($1,$1,\'active\',\'test\',$1,now()) ON CONFLICT DO NOTHING', [id])
    vi.useFakeTimers({ toFake: ['Date'] })
  }, 180_000)
  afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await database?.close() }, 60_000)
  beforeEach(async () => { await openAccount(db(), '2027-03-20T09:00:00Z'); await limitOf(db(), '2027-03', 10); await cost(db(), new Date(at('2027-03-20T09:00:00Z').getTime() - DAY), 12) })

  it('🔴 six runs at the same moment pause each campaign once, and on the 1st six bring it back once', async () => {
    for (let round = 0; round < 4; round++) {
      if (round) { clock(`2027-0${3 + round}-20T09:00:00Z`); await limitOf(db(), `2027-0${3 + round}`, 10); await cost(db(), `2027-0${3 + round}-19`, 12) }
      const before = shop.sent.length
      await all(runBudgetEnforceOnce, runBudgetEnforceOnce, runLowBidWatchOnce, runBudgetEnforceOnce, runLowBidWatchOnce, runBudgetEnforceOnce); await Promise.all([send(), send(), send()]); await settle(); expect(states('sb', 'sv')).toEqual(PAUSED2)
      clock(`2027-0${4 + round}-01T00:00:00Z`); await all(runBudgetEnforceOnce, lookAtLimitPauses, runLowBidWatchOnce, runBudgetEnforceOnce, lookAtLimitPauses, runLowBidWatchOnce); await Promise.all([send(), send(), send()]); await settle()
      expect(states('sb', 'sv')).toEqual(ON2); expect(shop.sent.slice(before).map((s) => `${s.key} ${s.to}`).sort()).toEqual(['sb ENABLED', 'sb PAUSED', 'sv ENABLED', 'sv PAUSED'])
    }
    expect((await notes('sb')).map((n) => n.endedWhy)).toEqual(['back', 'back', 'back', 'back'])
  })
  it('🔴 a person presses "bring back" while the guard and the watch look and the queue is sent: it is on, and stays on', async () => {
    for (let round = 0; round < 6; round++) {
      await openAccount(db(), '2027-03-20T09:00:00Z'); await limitOf(db(), '2027-03', 10); await cost(db(), '2027-03-19', 12); await inside(() => runBudgetEnforceOnce()); if (round % 2) await send()
      await Promise.all([inside(() => bringBack({ campaignIds: ['sb'], actor: KIM })), send(), inside(() => runLowBidWatchOnce()), inside(() => runBudgetEnforceOnce()), send()]); await settle(); pass(HOUR); await inside(() => runBudgetEnforceOnce()); await settle()
      expect([round, states('sb', 'sv'), (await notes('sb')).map((n) => n.backWhy)]).toEqual([round, ['ENABLED', 'PAUSED'], ['person']]); expect(askedOf('sb').at(-1) ?? 'ENABLED').toBe('ENABLED')
    }
  })
  it('🔴 the limit is taken away while the pause is on its way: nothing stays off', async () => {
    for (let round = 0; round < 6; round++) {
      await openAccount(db(), '2027-03-20T09:00:00Z'); await limitOf(db(), '2027-03', 10); await cost(db(), '2027-03-19', 12)
      await Promise.all([inside(() => runBudgetEnforceOnce()).then(send), limitOf(db(), '2027-03', null).then(() => inside(() => runLowBidWatchOnce())), send()]); await settle(); pass(HOUR); await inside(() => runBudgetEnforceOnce()); await settle()
      expect([round, states('sb', 'sv')]).toEqual([round, ON2]); expect(await inside(() => db().adsLimitPause.count({ where: { endedAt: null } }))).toBe(0)
    }
  })
  it('🔴 one business never sees the pauses, the switch or the campaigns of another', async () => {
    await inside(() => runBudgetEnforceOnce()); await settle(); const other = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: TWO, actorUserId: null, membershipId: null, roleKeys: [] }, work)
    expect(await other(() => db().adsLimitPause.count({}))).toBe(0); expect(await other(() => bringBack({ market: 'IT', actor: KIM }))).toEqual([]); await other(() => lookAtLimitPauses()); expect(states('sb', 'sv')).toEqual(PAUSED2)
    await inside(() => db().adsAutomationState.updateMany({ data: { goOnAtLimitMarkets: ['IT'] } })); expect([(await inside(() => limitPauseSwitch()))('IT'), (await other(() => limitPauseSwitch()))('IT')]).toEqual([false, true])
  })
})
