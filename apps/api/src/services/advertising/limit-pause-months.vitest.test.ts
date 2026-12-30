/**
 * Random months with the 1st inside (also the weeks of the clock change, and a year's end), for what the budget guard pauses at the month limit
 * (limit-pause.service.ts): the limit moves, the switches go on and off, the server sleeps, Amazon is busy or loses its answer, its lists are old, and people
 * switch on, off and archive, at Amazon and in Nexus. After each story all is quiet for two hours, and then every campaign stands as the rule says; and on the
 * next 1st everything that Nexus paused is on. SEEDS and FROM run more of them. The real parts on PGlite, as in limit-pause.vitest.test.ts.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { closeWorld, db, dbMock, inside, openWorld, queueMock } from '../../test-support/low-bid-world.js'
import { DAY, HOUR, MINUTE, amazonMock, bidsOf, clock, cost, limitOf, listAsOf, openAccount, pass, set, shop, type Key } from '../../test-support/limit-pause-world.js'

vi.mock('../../db.js', () => dbMock())
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.mock('./ads-automation-notify.service.js', () => ({ notifyAutomation: vi.fn(async () => 0) }))
vi.mock('./ads-engine-lock.js', async (original) => ({ ...(await original<object>()), engineLockHeld: async () => ({ held: false }), withEngineLock: async (_w: string, _e: string, fn: () => Promise<unknown>) => ({ ran: true, value: await fn() }) }))

const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js'), { runBudgetEnforceOnce } = await import('../../jobs/ad-budget-enforce.job.js'), { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js')
const { ingestCampaigns } = await import('./ads-v1-sync.service.js'), { bringBack, keepOff, setLimitPause } = await import('./limit-pause.service.js'), { haltAutomation, resumeAutomation, setAutonomy } = await import('./ads-automation-state.service.js')
const { recordCronRun } = await import('../../utils/cron-observability.js'), job = () => recordCronRun('ad-budget-enforce', runBudgetEnforceOnce)
const KIM = 'user:kim' as const, BRANDS = ['sb', 'sv'] as const, MONTHS = ['2027-03', '2026-10', '2026-12', '2028-02', '2027-04'], FROM = Number(process.env.FROM ?? 1), SEEDS = Number(process.env.SEEDS ?? 6)
const next = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1)), monthNow = () => new Date().toISOString().slice(0, 7)

vi.setConfig({ testTimeout: 120_000 })
beforeAll(async () => { vi.useFakeTimers({ toFake: ['Date'] }); await openWorld() }, 180_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await closeWorld() }, 30_000)
beforeEach(() => { for (const [k, v] of Object.entries({ NEXUS_AMAZON_ADS_MODE: 'live', NEXUS_ENABLE_AMAZON_ADS_CRON: '1', NEXUS_BUDGET_ENFORCE_APPLY: '1' })) vi.stubEnv(k, v) })

it.each(Array.from({ length: SEEDS }, (_, i) => FROM + i))('🔴 story %i', async (seed) => {
  let x = (seed * 2654435761) >>> 0
  const r = () => { x = (x + 0x6d2b79f5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const n = (from: number, to: number) => from + Math.floor(r() * (to - from + 1)), one = <T,>(all: readonly T[]) => all[n(0, all.length - 1)]!, p = (share: number) => r() < share
  const month = one(MONTHS), first = next(month), said: string[] = [], say = (what: string) => { said.push(`${new Date().toISOString().slice(5, 16)} ${what}`) }
  await openAccount(db(), new Date(first.getTime() - n(1, 5) * DAY - n(0, 23) * HOUR - n(0, 59) * MINUTE).toISOString())
  const limits = new Map<string, number | null>([[month, one([10, 20, 40])], [first.toISOString().slice(0, 7), one([5, 20, 60, null])]]); for (const [m, euros] of limits) await limitOf(db(), m, euros)
  const report = async (when: Date) => cost(db(), when, one([0, 3, 8, 15])), reported = new Set<string>(); await report(new Date(Date.now() - DAY)); reported.add(new Date(Date.now() - DAY).toISOString().slice(0, 10))
  const send = () => inside(() => drainAdsSyncOnce(200)), read = (old: number) => inside(() => ingestCampaigns('P-IT', listAsOf(old) as never)), open = () => inside(() => db().adsLimitPause.findMany({ where: { endedAt: null } }))
  /** Left off by a person, or paused by one: the last note says so, and Nexus does not switch it on. */
  const leftOff = async (key: Key) => (await inside(() => db().adsLimitPause.findMany({ where: { campaignId: key }, orderBy: { pausedAt: 'desc' }, take: 1 })))[0]?.endedWhy === 'stays_paused'
  /**
   * What a person did at Amazon, and Nexus has not looked at yet: they do not change their mind before that, or nobody could tell. Nor do they act in the
   * minutes in which a write of Nexus for that campaign is on its way: Amazon keeps one state, and does not say whose it is.
   */
  const unread = new Set<Key>(), readNow = new Set<Key>()
  const seen = async (old = 0) => { await read(old); if (!old) for (const key of unread) readNow.add(key) }
  const looked = async (work: () => Promise<unknown>) => { await inside(work); if (shop.mode === 'ok') for (const key of readNow) unread.delete(key); readNow.clear() }
  const DO: Array<[number, () => Promise<unknown>]> = [
    [22, async () => { say('guard'); await looked(() => job()) }], [14, async () => { say('watch'); await looked(() => runLowBidWatchOnce()) }], [30, async () => { say('send'); await send() }],
    [9, async () => { const old = one([0, 0, HOUR, 3 * HOUR]); say(`list, ${old / HOUR} h old`); await seen(old) }],
    [4, async () => { const m = monthNow(), euros = one([5, 20, 60, 100, null]); say(`limit ${euros}`); limits.set(m, euros); await limitOf(db(), m, euros) }],
    [2, async () => { const on = p(0.6); say(`switch ${on}`); await inside(() => setLimitPause('IT', on, KIM)) }], [2, async () => { const v = p(0.6) ? '1' : '0'; say(`guard works ${v}`); vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', v) }],
    [2, async () => { const a = one(['AUTO', 'AUTO', 'SUGGEST'] as const); say(a); await inside(() => setAutonomy(a, KIM)) }], [2, async () => { const on = p(0.5); say(on ? 'stop all' : 'start'); await inside(() => (on ? haltAutomation('test', KIM) : resumeAutomation(KIM))) }],
    [6, async () => { shop.mode = one(['ok', 'ok', 'busy', 'lost', 'no', 'deaf'] as const); say(`Amazon ${shop.mode}`) }],
    [4, async () => { const key = one(BRANDS); if (unread.has(key) || shop.state.get(key) === 'ARCHIVED' || (await inside(() => db().adMutation.count({ where: { entityId: key, field: 'status', state: { in: ['PENDING', 'IN_FLIGHT'] } } })))) return; const to = p(0.12) ? 'ARCHIVED' : shop.state.get(key) === 'ENABLED' ? 'PAUSED' : 'ENABLED'; say(`a person at Amazon: ${key} ${to}`); set(key, to, 'person'); unread.add(key) }],
    [4, async () => { const key = one(BRANDS); say(`bring back ${key}`); await inside(() => bringBack({ campaignIds: [key], actor: KIM })) }], [2, async () => { const key = one(BRANDS); say(`leave off ${key}`); await inside(() => keepOff({ campaignIds: [key], actor: KIM })) }],
    // A press within minutes of the pause, before any look, and Amazon does not take it at once.
    [4, async () => { const key = one(BRANDS), mode = one(['no', 'lost', 'busy', 'ok'] as const); say(`guard, sent, and at once: ${mode}, bring back ${key}`); shop.mode = 'ok'; await looked(() => job()); await send(); pass(n(1, 4) * MINUTE); shop.mode = mode; await inside(() => bringBack({ campaignIds: [key], actor: KIM })); await send(); shop.mode = 'ok' }],
  ]
  const all = DO.reduce((sum, [w]) => sum + w, 0), pick = () => { let at = r() * all; for (const [w, what] of DO) { at -= w; if (at <= 0) return what } return DO[0]![1] }
  const step = async (ms: number) => { pass(ms); for (let d = new Date(Date.now() - DAY); d >= new Date(Date.now() - 3 * DAY); d = new Date(d.getTime() - DAY)) { const key = d.toISOString().slice(0, 10); if (!reported.has(key) && new Date().getUTCHours() >= 3) { reported.add(key); await report(d) } } }
  const until = first.getTime() + n(1, 3) * DAY
  while (Date.now() < until) { await step(p(0.04) ? n(5, 40) * HOUR : p(0.35) ? n(1, 5) * HOUR : n(1, 40) * MINUTE); await pick()() }

  // ── quiet: the guard works, Amazon answers, and nobody presses ──
  shop.mode = 'ok'; vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '1'); await inside(() => setAutonomy('AUTO', KIM)); await inside(() => resumeAutomation(KIM)); say('quiet')
  const quiet = async () => { for (let i = 0; i < 12; i++) { await step(10 * MINUTE); await seen(); await inside(() => (i % 2 ? runLowBidWatchOnce() : job())); await send() } }
  const right = async () => {
    const m = monthNow(), cap = limits.get(m) ?? null, on = !(await inside(() => db().adsAutomationState.findFirst({}))).goOnAtLimitMarkets.includes('IT'), held = await open()
    const spent = (await inside(() => db().amazonAdsDailyPerformance.findMany({ where: { marketplace: 'IT', date: { gte: new Date(`${m}-01T00:00:00Z`), lte: new Date() } } }))).reduce((sum: number, row: { costMicros: bigint }) => sum + Number(row.costMicros) / 1e6, 0), over = cap != null && spent >= cap, sc = await inside(() => db().campaign.findUniqueOrThrow({ where: { id: 'sc' }, select: { bidsSuppressedBy: true, bidsGiveBackAt: true, bidsGiveBackBy: true } })), why = `over ${over}, on ${on}, sc ${JSON.stringify(sc)}\n${said.slice(-60).join('\n')}`
    const kept = new Set((await inside(() => db().adsLimitPause.findMany({ where: { month: m, OR: [{ endedWhy: { in: ['somebody_on', 'stays_paused'] } }, { backWhy: 'person' }] } }))).map((q: { campaignId: string }) => q.campaignId))
    /**
     * Bids whose last way back never arrived (three answers lost, or a queue that slept for more than a day): Nexus says they are low, and Amazon has the old
     * ones. A new stop then finds nothing to lower (ads-bid-suppression.service.ts, for every kind of ad, older than this pause). They are not judged while a
     * stop holds them; the way back is.
     */
    const lost = async (key: 'sp' | 'sc') => { const [last] = await inside(() => db().adMutation.findMany({ where: { entityId: { in: [`${key}-g`, `${key}-t`] }, field: { in: ['bid', 'defaultBid'] } }, orderBy: { createdAt: 'desc' }, take: 1 })); return !!last && last.state !== 'APPLIED' && Number(last.intendedValue) > 2 }
    for (const [key, low, own] of [['sp', over, [40, 60]], ['sc', over && on, [80, 70]]] as const) if (!low || !(await lost(key))) expect(bidsOf(key), `${key}\n${why}`).toEqual(low ? [2, 2] : own)
    for (const key of BRANDS) {
      const state = shop.state.get(key), last = shop.was.filter((w) => w.key === key).at(-1)!, note = held.filter((q: { campaignId: string }) => q.campaignId === key), at = `${key} ${state}, over ${over}, on ${on}\n${why}`
      expect((await inside(() => db().campaign.findUniqueOrThrow({ where: { id: key } }))).status, at).toBe(state)
      expect(note.length, at).toBe(state === 'PAUSED' && last.by === 'nexus' && !(await leftOff(key)) ? 1 : 0)
      if (state === 'ARCHIVED') continue
      if (over && on) { if (!kept.has(key)) expect(state, at).toBe('PAUSED') } else if (last.by === 'nexus' && !(await leftOff(key))) expect(state, at).toBe('ENABLED')
    }
  }
  await quiet(); await right()
  // Nothing else was ever touched, and nothing was asked that is not on or off.
  expect(shop.sent.filter((q) => !(BRANDS as readonly string[]).includes(q.key) || !['PAUSED', 'ENABLED'].includes(q.to))).toEqual([]); expect(shop.state.get('man')).toBe('PAUSED')
  const notes = await inside(() => db().adsLimitPause.findMany({})) as Array<{ campaignId: string; month: string; pausedAt: Date; endedAt: Date | null; endedWhy: string | null; backWhy: string | null }>
  for (const q of notes.filter((a) => a.endedAt && (a.endedWhy === 'somebody_on' || a.endedWhy === 'stays_paused' || a.backWhy === 'person'))) expect(notes.filter((b) => b.campaignId === q.campaignId && b.month === q.month && b.pausedAt >= q.endedAt!), said.join('\n')).toEqual([])
  // What a person switched off is never switched on by Nexus, only by a press of a person in Nexus.
  const presses = (await inside(() => db().adMutation.findMany({ where: { field: 'status', actor: KIM, intendedValue: 'ENABLED' } }))) as Array<{ entityId: string; createdAt: Date }>
  for (const s of shop.sent.filter((q) => q.to === 'ENABLED' && q.took && !presses.some((m) => m.entityId === q.key && m.createdAt <= q.at && q.at.getTime() - m.createdAt.getTime() < DAY))) { const before = shop.was.filter((w) => w.key === s.key && w.at < s.at.getTime()).at(-1)!; expect([before.by, before.to], `${s.key} ${s.at.toISOString()}\n${said.join('\n')}`).not.toEqual(['person', 'PAUSED']) }

  // ── the next 1st: everything that Nexus paused is on again ──
  clock(next(monthNow())); const m = monthNow(); limits.set(m, 100); await limitOf(db(), m, 100); await quiet(); await right(); expect(await open()).toEqual([])
})
