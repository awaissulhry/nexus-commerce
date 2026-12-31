/**
 * A small advertising account for the tests of a stop's low bids: Amazon is a map of bids, the write gate answers what the
 * test says, and one campaign has one ad group and two keywords. The suppression service, the mutation layer, the queue
 * and the ads worker are the real ones, on PGlite with the production schema. All names and amounts are made up.
 *
 * vi.mock is hoisted per file, so each test file mocks the modules itself and hands them the factories below.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { formulaDatabase } from './formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

export interface GateAsk { campaignId?: string | null; isSuppression?: boolean; intendedValueCents?: number | null; actor?: string | null; manual?: boolean }
export type GateAnswer = { allowed: true; mode: 'live'; profileId: string } | { allowed: false; deniedAt: string; reason: string }
export const OPEN: GateAnswer = { allowed: true, mode: 'live', profileId: 'P-TEST' }
export const denied = (deniedAt: string): GateAnswer => ({ allowed: false, deniedAt, reason: `${deniedAt} (test)` })
/** A halt as the real gate judges it: only a lowering passes. */
export const HALTED = (ask: GateAsk): GateAnswer => (ask.isSuppression ? OPEN : denied('automation_halted'))

export const world = {
  database: null as Pick<Awaited<ReturnType<typeof formulaDatabase>>, 'client' | 'close'> | null,
  /** External id → the bid Amazon holds, in cents. */
  amazon: new Map<string, number>(),
  /** The ad groups Amazon has, by external id. */
  adGroupsAtAmazon: new Map<string, { campaignId: string }>([['X-g', { campaignId: 'X-c' }]]),
  /** Every bid sent, in order. */
  sent: [] as Array<{ id: string; cents: number }>,
  /** Amazon takes up to this many milliseconds to answer a write (a race needs overlapping calls). */
  slowMs: 0,
  /** The next writes fail with this. */
  fail: null as string | null,
  /** Every bid of these (external id) is refused with this, whatever it is. */
  refuses: new Map<string, string | ((cents: number) => string | null)>(),
  /** Every bid Amazon was asked for, taken or not (external id). */
  calls: [] as string[],
  gate: ((_ask: GateAsk) => OPEN) as (ask: GateAsk) => GateAnswer,
  asked: 0,
  /** The process ends at its next call of this database operation ('adTarget.findMany'), once. */
  endsAt: null as string | null,
  /** The percents of places Amazon has for a campaign, and every set of them that was sent. */
  lanes: new Map<string, Array<{ placement: string; percentage: number }>>(),
  sentLanes: [] as Array<{ id: string; lanes: Array<{ placement: string; percentage: number }> }>,
  /** What Amazon does with percents of places instead: whether it takes them, and the error that Nexus hears (a lost answer: taken, and an error); `of`: for this campaign only (external id). */
  lanesAnswer: null as { takes: boolean; error: string; of?: string } | null,
  /** Percents are on their way to Amazon: this runs before they arrive, once. */
  beforeLanes: null as (() => Promise<unknown>) | null,
  /** The jobs asked for, with their delay. They never run by themselves: the drain sends what is due. */
  jobs: [] as Array<{ queueId: string; delay: number }>,
  /** The `after` next transactions work, then `times` fail: they never begin, or (`atEnd`) run out of time after their last statement. */
  noTransaction: null as { after: number; times: number; atEnd?: boolean } | null,
  /** What was asked of the plain client while a transaction of the same work was open: that needs a second connection. */
  outsideTheTransaction: [] as string[],
  /** The nth next call of this database operation gets its answer only when `go` is over: what it read is old by then. */
  slowRead: null as { of: string; nth: number; reached: () => void; go: Promise<unknown>; before?: boolean } | null,
}
export const db = () => world.database!.client
const inTransaction = new AsyncLocalStorage<true>()
export const inside = <T>(work: () => Promise<T>) =>
  withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)

export async function dbMock() {
  const { contextualDatabase } = await import('../lib/database-context.js')
  // A test file may open a second world: the wrapper belongs to the database it was made for.
  let wrapped: object | null = null, of: object | null = null
  const real = (p: PropertyKey) => {
    if (of !== world.database!.client) { of = world.database!.client; wrapped = contextualDatabase(of as never) }
    return Reflect.get(wrapped!, p)
  }
  const get = (_t: object, model: PropertyKey) => {
    if (inTransaction.getStore()) world.outsideTheTransaction.push(String(model))
    if (model === '$transaction' && world.noTransaction) {
      const no = world.noTransaction
      if (no.after > 0) no.after--
      else {
        if (--no.times <= 0) world.noTransaction = null
        if (no.atEnd) return (work: (tx: unknown) => Promise<unknown>, ...rest: unknown[]) => (real(model) as (...a: unknown[]) => Promise<unknown>)(async (tx: unknown) => { await work(tx); throw Object.assign(new Error('Transaction API error: Transaction already closed: the timeout for this transaction was 5000 ms.'), { code: 'P2028' }) }, ...rest)
        return async () => { throw Object.assign(new Error('Transaction API error: Unable to start a transaction in the given time.'), { code: 'P2028' }) }
      }
    }
    if (world.slowRead?.of.startsWith(`${String(model)}.`)) {
      return new Proxy({}, {
        get: (_m, p) => (p !== world.slowRead?.of.split('.')[1] ? Reflect.get(real(model) as object, p) : async (args: unknown) => {
          const slow = world.slowRead
          const last = !!slow && --slow.nth === 0
          if (last) world.slowRead = null
          if (last && slow.before) { slow.reached(); await slow.go }
          const answer = await (Reflect.get(real(model) as object, p) as (a: unknown) => Promise<unknown>)(args)
          if (last && !slow.before) { slow.reached(); await slow.go }
          return answer
        }),
      })
    }
    if (model === '$transaction') {
      return (work: unknown, ...rest: unknown[]) => (real(model) as (...a: unknown[]) => Promise<unknown>)(typeof work === 'function' ? (tx: unknown) => inTransaction.run(true, () => (work as (t: unknown) => unknown)(tx)) : work, ...rest)
    }
    if (!world.endsAt?.startsWith(`${String(model)}.`)) return real(model)
    const operation = world.endsAt.split('.')[1]
    return new Proxy({}, {
      get: (_m, p) => (p === operation ? () => { world.endsAt = null; throw new Error('process ended') } : Reflect.get(real(model) as object, p)),
    })
  }
  return { default: new Proxy({}, { get }) }
}
export function queueMock() {
  const queue = { add: async (_name?: string, data?: { queueId?: string }, opts?: { delay?: number }) => { if (data?.queueId) world.jobs.push({ queueId: data.queueId, delay: opts?.delay ?? 0 }); return {} }, addBulk: async (jobs: Array<{ data?: { queueId?: string }; opts?: { delay?: number } }> = []) => { for (const j of jobs) if (j.data?.queueId) world.jobs.push({ queueId: j.data.queueId, delay: j.opts?.delay ?? 0 }); return [] }, getJob: async () => null, getJobCounts: async () => ({}) }
  return {
    addJobSafely: async () => ({ enqueued: false, skipped: true }),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on() {} }, channelSyncQueueEvents: { on() {} }, getQueueStats: async () => ({}), initializeQueue: async () => true, closeQueue: async () => {},
    getRedisRuntimeStatus: () => ({ configured: true, status: 'ready' }), resolveRedisTarget: () => null, resetEnqueueCircuitForTests() {}, redis: null,
  }
}
export const gateMock = async (original: () => Promise<object>) => ({
  ...(await original()),
  checkAdsWriteGate: async (ask: GateAsk) => { world.asked++; return world.gate(ask) },
  logGateDeny: () => undefined, recordSuccessfulWrite: async () => undefined, recordCampaignLiveWrite: async () => undefined,
})
export const amazonMock = async (original: () => Promise<object>) => {
  const write = async (_ctx: unknown, id: string, patch: { bid?: number; defaultBid?: number; placementBidding?: Array<{ placement: string; percentage: number }> }) => {
    if (world.slowMs) await new Promise((done) => setTimeout(done, Math.random() * world.slowMs))
    const eur = patch.bid ?? patch.defaultBid
    if (eur != null) world.calls.push(id)
    if (world.fail) return { ok: false, mode: 'live', rawResponse: null, error: world.fail }
    if (patch.placementBidding) {
      const first = world.beforeLanes; world.beforeLanes = null; if (first) await first()
      const no = world.lanesAnswer?.of && world.lanesAnswer.of !== id ? null : world.lanesAnswer; if (!no || no.takes) world.lanes.set(id, patch.placementBidding); world.sentLanes.push({ id, lanes: patch.placementBidding })
      if (no) return { ok: false, mode: 'live', rawResponse: null, error: no.error }
    }
    const no = eur == null ? undefined : world.refuses.get(id), why = typeof no === 'function' ? no(Math.round(eur! * 100)) : no
    if (why) return { ok: false, rawResponse: null, error: why }
    if (eur != null) { const cents = Math.round(eur * 100); world.amazon.set(id, cents); world.sent.push({ id, cents }) }
    return { ok: true, mode: 'live', rawResponse: {} }
  }
  return {
    ...(await original()), adsMode: () => 'live', updateTarget: write,
    listCampaignsV3: async (_ctx: unknown, o: { campaignIds: string[] }) => o.campaignIds.map((campaignId) => ({ campaignId, dynamicBidding: { strategy: 'LEGACY_FOR_SALES', placementBidding: world.lanes.get(campaignId) ?? [] } })), updateAdGroup: write, updateCampaign: write,
    listAdGroupsV3: async (_ctx: unknown, o: { campaignIds?: string[] }) => [...world.adGroupsAtAmazon].filter(([, g]) => o.campaignIds?.includes(g.campaignId)).map(([adGroupId, g]) => ({ adGroupId, campaignId: g.campaignId, name: adGroupId, state: 'ENABLED', ...(world.amazon.has(adGroupId) ? { defaultBid: world.amazon.get(adGroupId)! / 100 } : {}) })),
    // The v3 keyword list, as Amazon answers it: the bids it holds now.
    liveCall: async (call: { path: string }) => {
      if (call.path === '/sp/keywords/list') {
        const rows = await db().adTarget.findMany({ where: { kind: 'KEYWORD', isNegative: false, externalTargetId: { not: null } }, include: { adGroup: true } })
        return { keywords: rows.map((t) => ({ keywordId: t.externalTargetId, adGroupId: t.adGroup.externalAdGroupId, keywordText: t.expressionValue, matchType: t.expressionType, state: 'ENABLED', ...(world.amazon.has(t.externalTargetId!) ? { bid: world.amazon.get(t.externalTargetId!)! / 100 } : {}) })) }
      }
      return {}
    },
  }
}

export async function openWorld(): Promise<void> { world.database = await formulaDatabase() }
/**
 * Somebody who works in a business: this one, or another one that is made for them. With business profiles on only the active
 * members of the business are told of what happens in it (ads-automation-notify.service.ts), as on the live site.
 */
export async function member(id: string, business: string = LEGACY_WORKSPACE_ID): Promise<void> {
  const q = world.database!.client
  if (business !== LEGACY_WORKSPACE_ID) await q.$executeRawUnsafe(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING`, business)
  await q.userProfile.create({ data: { id, email: `${id}@example.test`, displayName: 'Test person', passwordHash: 'x', status: 'active' } as never })
  await q.workspaceMembership.create({ data: { workspaceId: business, userId: id, status: 'active' } })
}
export async function closeWorld(): Promise<void> { await world.database?.close() }

/** One live campaign: ad group default 40¢, keyword one 35¢, keyword two 60¢ — the same at Amazon. */
export async function resetWorld(): Promise<void> {
  world.amazon.clear(); world.adGroupsAtAmazon = new Map([['X-g', { campaignId: 'X-c' }]]); world.sent = []; world.calls = []; world.jobs = []; world.lanes.clear(); world.sentLanes = []; world.lanesAnswer = null; world.beforeLanes = null; world.refuses.clear(); world.fail = null; world.slowMs = 0; world.gate = () => OPEN; world.asked = 0; world.endsAt = null; world.noTransaction = null; world.slowRead = null
  await inside(async () => {
    const d = db()
    for (const table of [d.adPress, d.adMutation, d.outboundSyncQueue, d.advertisingActionLog, d.campaignBidHistory, d.bidHold, d.adSchedule, d.rankTarget, d.automationRule, d.adTarget, d.adProductAd, d.adGroup, d.campaign] as Array<{ deleteMany: (a: object) => Promise<unknown> }>) await table.deleteMany({})
    await d.campaign.create({ data: { id: 'c', name: 'Test campaign', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', externalCampaignId: 'X-c', dailyBudget: '20.00', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } as never })
    await d.adGroup.create({ data: { id: 'g', campaignId: 'c', name: 'Test ad group', externalAdGroupId: 'X-g', defaultBidCents: 40 } as never })
    for (const [id, bidCents] of [['t1', 35], ['t2', 60]] as const) await d.adTarget.create({ data: { id, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `kw ${id}`, externalTargetId: `X-${id}`, bidCents } as never })
  })
  world.amazon.set('X-g', 40); world.amazon.set('X-t1', 35); world.amazon.set('X-t2', 60)
}

/** What Nexus holds: the campaign's stop, and each bid with what it remembers. */
export async function nexus() {
  return inside(async () => {
    const c = await db().campaign.findUniqueOrThrow({ where: { id: 'c' } })
    const g = await db().adGroup.findUniqueOrThrow({ where: { id: 'g' } })
    const t = await db().adTarget.findMany({ orderBy: { id: 'asc' } })
    return {
      stop: c.bidsSuppressedAt ? 'on' : c.bidsGiveBackAt ? 'lifting' : 'none', by: c.bidsSuppressedBy ?? c.bidsGiveBackBy,
      g: [g.defaultBidCents, g.suppressedFromBidCents], ...Object.fromEntries(t.map((x) => [x.id, [x.bidCents, x.suppressedFromBidCents]])),
    } as { stop: string; by: string | null; g: [number, number | null]; [id: string]: unknown }
  })
}
/** The nth next call of this database operation ('adTarget.findMany') has its answer only after `then` ran; `before`: it is done only then. */
export function meanwhile(of: string, nth: number, then: () => Promise<unknown>, before = false): void {
  let go = () => undefined as void
  const gate = new Promise<void>((done) => { go = done })
  world.slowRead = { of, nth, reached: () => { void then().finally(go) }, go: gate, before }
}
export const atAmazon = () => ({ g: world.amazon.get('X-g'), t1: world.amazon.get('X-t1'), t2: world.amazon.get('X-t2') })

/** Every waiting time is over: retries are due, and what was refused or failed is old enough to ask again. */
export async function later(hours = 7): Promise<void> {
  await inside(async () => {
    await db().outboundSyncQueue.updateMany({ where: { syncStatus: 'PENDING' }, data: { nextRetryAt: null, holdUntil: new Date(Date.now() - 1_000) } })
    for (const m of await db().adMutation.findMany({ where: { state: { in: ['FAILED', 'CANCELLED', 'APPLIED'] } }, select: { id: true, createdAt: true } })) {
      await db().adMutation.update({ where: { id: m.id }, data: { createdAt: new Date(m.createdAt.getTime() - hours * 3_600_000) } })
    }
    // The 0 % of a stop that Amazon refused for good (services/advertising/stop-places.ts).
    for (const c of await db().campaign.findMany({ select: { id: true, suppressedFromPlacements: true } })) {
      const lanes = Array.isArray(c.suppressedFromPlacements) ? (c.suppressedFromPlacements as Array<{ no?: string }>) : []
      if (lanes.some((l) => l?.no)) await db().campaign.update({ where: { id: c.id }, data: { suppressedFromPlacements: lanes.map((l) => (l.no ? { ...l, no: new Date(new Date(l.no).getTime() - hours * 3_600_000).toISOString() } : l)) as never } })
    }
  })
}

/** Some hours go by: the stops, the lifts, the holds and every write are that much older, and every waiting time is over. */
export async function hoursPass(hours = 3): Promise<void> {
  await later(Math.max(7, hours))
  const back = <T extends Date | null>(d: T) => (d ? new Date(d.getTime() - hours * 3_600_000) : d)
  await inside(async () => {
    for (const c of await db().campaign.findMany({ select: { id: true, bidsSuppressedAt: true, bidsGiveBackAt: true } })) await db().campaign.update({ where: { id: c.id }, data: { bidsSuppressedAt: back(c.bidsSuppressedAt), bidsGiveBackAt: back(c.bidsGiveBackAt) } })
    for (const g of await db().adGroup.findMany({ select: { id: true, bidsSuppressedAt: true, bidsGiveBackAt: true } })) await db().adGroup.update({ where: { id: g.id }, data: { bidsSuppressedAt: back(g.bidsSuppressedAt), bidsGiveBackAt: back(g.bidsGiveBackAt) } })
    for (const x of await db().campaignBidHistory.findMany({ select: { id: true, changedAt: true } })) await db().campaignBidHistory.update({ where: { id: x.id }, data: { changedAt: back(x.changedAt)! } })
    for (const x of await db().bidHold.findMany({ select: { id: true, createdAt: true } })) await db().bidHold.update({ where: { id: x.id }, data: { createdAt: back(x.createdAt)! } })
  })
}

/** Nine more keywords (t3 … t11), 50¢ each: a campaign long enough for a race. */
export async function moreKeywords(): Promise<void> {
  await inside(async () => {
    for (let k = 3; k < 12; k++) {
      await db().adTarget.create({ data: { id: `t${k}`, adGroupId: 'g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `kw t${k}`, externalTargetId: `X-t${k}`, bidCents: 50 } as never })
      world.amazon.set(`X-t${k}`, 50)
    }
  })
}
