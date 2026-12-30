/**
 * Random months with the 1st inside (also the weeks of the clock change, and a year's end), for what the budget guard pauses at the month limit
 * (limit-pause.service.ts): the limit moves, the switches go on and off, the server sleeps, Amazon is busy or loses its answer, its lists are old, and people
 * switch on, off and archive, at Amazon and in Nexus. After each story all is quiet for two hours, and then every campaign stands as the rule says; and on the
 * next 1st everything that Nexus paused is on. The nights are the hour around midnight of the 1st alone. SEEDS, NIGHTS and FROM run more of them. The real parts on PGlite, as in limit-pause.vitest.test.ts.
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
const KIM = 'user:kim' as const, BRANDS = ['sb', 'sv'] as const, MONTHS = ['2027-03', '2026-10', '2026-12', '2028-02', '2027-04'], FROM = Number(process.env.FROM ?? 1), SEEDS = Number(process.env.SEEDS ?? 6), NIGHTS = Number(process.env.NIGHTS ?? 12)
const next = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1)), monthNow = () => new Date().toISOString().slice(0, 7)

vi.setConfig({ testTimeout: 120_000 })
beforeAll(async () => { vi.useFakeTimers({ toFake: ['Date'] }); await openWorld() }, 180_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await closeWorld() }, 30_000)
beforeEach(() => { for (const [k, v] of Object.entries({ NEXUS_AMAZON_ADS_MODE: 'live', NEXUS_ENABLE_AMAZON_ADS_CRON: '1', NEXUS_BUDGET_ENFORCE_APPLY: '1' })) vi.stubEnv(k, v) })

/** `night`: only the hour around midnight of the 1st, minute by minute. */
const story = async (seed: number, only?: 'night') => {
  let x = (seed * 2654435761) >>> 0
  const r = () => { x = (x + 0x6d2b79f5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const n = (from: number, to: number) => from + Math.floor(r() * (to - from + 1)), one = <T,>(all: readonly T[]) => all[n(0, all.length - 1)]!, p = (share: number) => r() < share
  const month = one(MONTHS), first = next(month), said: string[] = [], say = (what: string) => { said.push(`${new Date().toISOString().slice(5, 16)} ${what}`) }
  await openAccount(db(), new Date(only ? first.getTime() - HOUR : first.getTime() - n(1, 5) * DAY - n(0, 23) * HOUR - n(0, 59) * MINUTE).toISOString())
  const limits = new Map<string, number | null>([[month, one([10, 20, 40])], [first.toISOString().slice(0, 7), one([5, 20, 60, null])]]); for (const [m, euros] of limits) await limitOf(db(), m, euros)
  const report = async (when: Date) => cost(db(), when, one([0, 3, 8, 15])), reported = new Set<string>(); await report(new Date(Date.now() - DAY)); reported.add(new Date(Date.now() - DAY).toISOString().slice(0, 10))
  const send = () => inside(() => drainAdsSyncOnce(200)), read = (old: number) => inside(() => ingestCampaigns('P-IT', listAsOf(old) as never)), open = () => inside(() => db().adsLimitPause.findMany({ where: { endedAt: null } }))
  /**
   * What a person left off in Nexus. The story remembers it by itself and never asks the note: a note that lets go of a campaign by mistake is a fault here.
   * It is over when somebody switches the campaign after that.
   */
  const left = new Map<Key, number>(), leftOff = (key: Key) => left.has(key) && !shop.was.slice(left.get(key)).some((w) => w.key === key)
  /** When somebody pressed "bring back" for it. */
  const pressed = new Map<Key, number[]>(), back = async (key: Key) => { pressed.set(key, [...(pressed.get(key) ?? []), Date.now()]); await inside(() => bringBack({ campaignIds: [key], actor: KIM })) }
  const DO: Array<[number, () => Promise<unknown>]> = [
    [26, async () => { const now = p(0.6); say(`guard${now ? ', and sent' : ''}`); await inside(() => job()); if (now) await send() }], [18, async () => { const now = p(0.6); say(`watch${now ? ', and sent' : ''}`); await inside(() => runLowBidWatchOnce()); if (now) await send() }], [30, async () => { say('send'); await send() }],
    [9, async () => { const old = one([0, 0, HOUR, 3 * HOUR]); say(`list, ${old / HOUR} h old`); await read(old) }],
    [4, async () => { const m = monthNow(), euros = one([5, 20, 60, 100, null]); say(`limit ${euros}`); limits.set(m, euros); await limitOf(db(), m, euros) }],
    [2, async () => { const on = p(0.6); say(`switch ${on}`); await inside(() => setLimitPause('IT', on, KIM)) }], [2, async () => { const v = p(0.6) ? '1' : '0'; say(`guard works ${v}`); vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', v) }],
    [2, async () => { const a = one(['AUTO', 'AUTO', 'SUGGEST'] as const); say(a); await inside(() => setAutonomy(a, KIM)) }], [2, async () => { const on = p(0.5); say(on ? 'stop all' : 'start'); await inside(() => (on ? haltAutomation('test', KIM) : resumeAutomation(KIM))) }],
    [6, async () => { shop.mode = one(['ok', 'ok', 'busy', 'lost', 'gone', 'no', 'deaf'] as const); say(`Amazon ${shop.mode}`) }],
    // A person at Amazon, at every moment: also while a write of Nexus is on its way, or its answer is lost.
    [9, async () => { const key = one(BRANDS); if (shop.state.get(key) === 'ARCHIVED') return; const to = p(0.05) ? 'ARCHIVED' : shop.state.get(key) === 'ENABLED' ? 'PAUSED' : 'ENABLED'; say(`a person at Amazon: ${key} ${to}`); set(key, to, 'person') }],
    [4, async () => { const key = one(BRANDS); say(`bring back ${key}`); await back(key); if (p(0.6)) await send() }], [2, async () => { const key = one(BRANDS); say(`leave off ${key}`); const [done] = await inside(() => keepOff({ campaignIds: [key], actor: KIM })); if (done?.ok) left.set(key, shop.was.length) }],
    // A press within minutes of the pause, before any look, and Amazon does not take it at once.
    [4, async () => { const key = one(BRANDS), mode = one(['no', 'lost', 'gone', 'busy', 'ok'] as const); say(`guard, sent, and at once: ${mode}, bring back ${key}`); shop.mode = 'ok'; await inside(() => job()); await send(); pass(n(1, 4) * MINUTE); shop.mode = mode; await back(key); await send(); shop.mode = 'ok' }],
    // Everything within minutes or hours: the limit is reached, or it goes; Nexus asks, and hears no, "too busy" or nothing; and a person switches it at Amazon.
    [16, async () => {
      const key = one(BRANDS), mode = one(['no', 'lost', 'gone', 'busy', 'busy', 'ok'] as const), m = monthNow(), held = (await open()).some((q: { campaignId: string }) => q.campaignId === key), euros = held ? null : 5; if (shop.state.get(key) === 'ARCHIVED') return
      say(`limit ${euros}, a look, sent: ${mode}, and a person at Amazon switches ${key}`); shop.mode = 'ok'; limits.set(m, euros); await limitOf(db(), m, euros); if (!held) await report(new Date(Date.now() - DAY)); await inside(() => job()); shop.mode = mode; await send(); pass(p(0.7) ? n(0, 12) * MINUTE : n(1, 9) * HOUR); if (p(0.4)) await send(); set(key, shop.state.get(key) === 'ENABLED' ? 'PAUSED' : 'ENABLED', 'person'); if (p(0.5)) await send(); if (p(0.7)) shop.mode = 'ok'
    }],
  ]
  const all = DO.reduce((sum, [w]) => sum + w, 0), pick = () => { let at = r() * all; for (const [w, what] of DO) { at -= w; if (at <= 0) return what } return DO[0]![1] }
  const step = async (ms: number) => { pass(ms); for (let d = new Date(Date.now() - DAY); d >= new Date(Date.now() - 3 * DAY); d = new Date(d.getTime() - DAY)) { const key = d.toISOString().slice(0, 10); if (!reported.has(key) && new Date().getUTCHours() >= 3) { reported.add(key); await report(d) } } }
  const until = first.getTime() + n(1, 3) * DAY
  /** Around midnight of the 1st: a person presses again and again within minutes, the queue is slow, and Amazon cannot always be read. */
  const night = async () => {
    const m = monthNow(); say('the night of the 1st'); shop.mode = 'ok'; if (p(0.8)) { limits.set(m, 5); await limitOf(db(), m, 5); await report(new Date(Date.now() - DAY)); await inside(() => job()); await send(); pass(12 * MINUTE); await inside(() => runLowBidWatchOnce()) }
    if (Date.now() < first.getTime() - 25 * MINUTE) clock(new Date(first.getTime() - n(0, 25) * MINUTE)); const key = one(BRANDS)
    /** What comes after what: a person who has just pressed is often followed by a look or by the queue, and a look by a person. */
    const after = { person: ['look', 'look', 'watch', 'send', 'person', 'mode'], look: ['person', 'person', 'person', 'send', 'mode', 'watch', 'back'], watch: ['person', 'person', 'person', 'send', 'mode', 'look', 'back'], send: ['person', 'look', 'watch', 'mode', 'other'], mode: ['look', 'look', 'watch', 'person', 'send'], back: ['person', 'person', 'watch', 'send'], halt: ['person', 'look', 'halt'], other: ['look', 'halt', 'person'] } as const
    let what: keyof typeof after = one(['look', 'mode', 'person', 'back', 'halt'])
    for (let i = n(12, 22); i > 0; i--) {
      pass(n(0, 3) * MINUTE)
      if (what === 'person') { if (shop.state.get(key) === 'ARCHIVED') return; const to = shop.state.get(key) === 'ENABLED' ? 'PAUSED' : 'ENABLED'; say(`a person at Amazon: ${key} ${to}`); set(key, to, 'person') }
      else if (what === 'look') { say('guard'); await inside(() => job()) } else if (what === 'watch') { say('watch'); await inside(() => runLowBidWatchOnce()) } else if (what === 'send') { say('send'); await send() }
      else if (what === 'mode') { shop.mode = one(['ok', 'ok', 'ok', 'deaf', 'deaf', 'busy', 'lost', 'gone', 'no'] as const); say(`Amazon ${shop.mode}`) } else if (what === 'back') { say(`bring back ${key}`); await back(key) }
      else if (what === 'halt') { const on = p(0.4); say(on ? 'stop all' : 'start'); await inside(() => (on ? haltAutomation('test', KIM) : resumeAutomation(KIM))) } else await pick()()
      what = one(after[what] as readonly (keyof typeof after)[])
    }
    await send()
  }
  while (!only && Date.now() < first.getTime() - HOUR) { await step(p(0.35) ? n(1, 5) * HOUR : n(1, 40) * MINUTE); await pick()() }
  await night()
  while (!only && Date.now() < until) { await step(p(0.04) ? n(5, 40) * HOUR : p(0.35) ? n(1, 5) * HOUR : n(1, 40) * MINUTE); await pick()() }

  // ── quiet: the guard works, Amazon answers, and nobody presses ──
  shop.mode = 'ok'; vi.stubEnv('NEXUS_BUDGET_ENFORCE_APPLY', '1'); await inside(() => setAutonomy('AUTO', KIM)); await inside(() => resumeAutomation(KIM)); say('quiet')
  // Longer than the six hours after which a bid that Amazon refused for good is asked for the last time (low-bid-memory.ts).
  const quiet = async () => { for (let i = 0; i < 12; i++) { await step((i > 3 && i < 8 ? 100 : 10) * MINUTE); await read(0); await inside(() => (i % 2 ? runLowBidWatchOnce() : job())); await send() } }
  /** A person switched it off while a pause of Nexus was in the queue (ten minutes at most), and Amazon said yes to that one: it reads as the pause of Nexus. No look in between: that one would have seen it. */
  const underWay = async (key: Key, off: number) => ((await inside(() => db().adMutation.findMany({ where: { entityId: key, field: 'status', intendedValue: 'PAUSED', state: 'APPLIED', createdAt: { lte: new Date(off), gte: new Date(off - 10 * MINUTE) }, settledAt: { gte: new Date(off) } }, select: { settledAt: true } }))) as Array<{ settledAt: Date }>).some((w) => !shop.reads.some((q) => q.keys.includes(key) && q.at > off && q.at < w.settledAt.getTime()))
  /**
   * Nobody can know it: somebody switched it on and off again after a pause of Nexus, and no look in between could read the "on" (for ten minutes after a pause
   * Amazon may still tell the old state, so Nexus does not believe an "on" then).
   */
  const unseen = (off: (typeof shop.was)[number]): boolean => {
    const own = shop.was.slice(0, shop.was.indexOf(off)).filter((q) => q.key === off.key), on = own.at(-1), before = own.at(-2), nexus = own.filter((q) => q.by === 'nexus' && q.to === 'PAUSED').at(-1)
    return on?.by === 'person' && before?.to === 'PAUSED' && nexus != null && !shop.reads.some((q) => q.keys.includes(off.key) && q.at >= Math.max(on.at, nexus.at + 10 * MINUTE) && q.at < off.at)
  }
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
    /**
     * Amazon refused a bid of the way back for good, twice and hours apart: Nexus asks no more, keeps the old bid in its memory and tells a person
     * (low-bid-memory.ts, for every kind of ad, older than this pause). Then the low bid stands, and the memory has to be the old bid.
     */
    const refused = async (key: 'sp' | 'sc') => {
      const [c, g, t] = await inside(() => Promise.all([db().campaign.findUniqueOrThrow({ where: { id: key } }), db().adGroup.findUniqueOrThrow({ where: { id: `${key}-g` } }), db().adTarget.findUniqueOrThrow({ where: { id: `${key}-t` } })])), open = c.bidsSuppressedAt != null || c.bidsGiveBackAt != null
      return Promise.all([[g.id, g.suppressedFromBidCents], [t.id, t.suppressedFromBidCents]].map(async ([id, memory]) => {
        const no = open ? [] : (await inside(() => db().adMutation.findMany({ where: { entityId: id, field: { in: ['bid', 'defaultBid'] } }, orderBy: { createdAt: 'desc' }, take: 40 }))) as Array<{ state: string; intendedValue: string; lastError: string | null; createdAt: Date }>
        const since = no.slice(0, Math.max(0, no.findIndex((q) => q.state === 'APPLIED'))).filter((q) => Number(q.intendedValue) > 2 && q.lastError?.includes('INVALID_ARGUMENT'))
        return since.length > 1 && since[0]!.createdAt.getTime() - since.at(-1)!.createdAt.getTime() >= 6 * HOUR ? memory as number : null
      }))
    }
    for (const [key, low, own] of [['sp', over, [40, 60]], ['sc', over && on, [80, 70]]] as const) {
      if (low) { if (!(await lost(key))) expect(bidsOf(key), `${key}\n${why}`).toEqual([2, 2]); continue }
      const no = await refused(key), at = bidsOf(key); expect(at.map((cents, i) => (cents === 2 && no[i] != null ? no[i] : cents)), `${key}, refused for good ${JSON.stringify(no)}\n${why}`).toEqual(own)
    }
    const tops = new Set<Key>(); for (const key of BRANDS) { const last = shop.was.filter((w) => w.key === key).at(-1)!; if (last.by === 'person' && last.to === 'PAUSED' && ((await underWay(key, last.at)) || unseen(last))) tops.add(key) }
    const onTop = (key: Key) => tops.has(key)
    for (const key of BRANDS) {
      const state = shop.state.get(key), last = shop.was.filter((w) => w.key === key).at(-1)!, note = held.filter((q: { campaignId: string }) => q.campaignId === key), at = `${key} ${state}, over ${over}, on ${on}\n${why}`
      expect((await inside(() => db().campaign.findUniqueOrThrow({ where: { id: key } }))).status, at).toBe(state)
      // It waits for a person: only after a write of Nexus that got no answer.
      const asks = note.some((q: { backWhy: string | null }) => q.backWhy === 'not_sure'), unanswered = shop.sent.some((q) => q.key === key && !q.answered); expect(!asks || (state === 'PAUSED' && unanswered), `waits for a person: ${at}`).toBe(true)
      if (state !== 'PAUSED') expect(note.length, at).toBe(0); else if (last.by === 'nexus') expect(note.length, at).toBe(leftOff(key) ? 0 : 1); else if (!asks && !onTop(key)) expect(note.length, at).toBe(0)
      if (state === 'ARCHIVED') continue
      if (over && on) { if (!kept.has(key)) expect(state, at).toBe('PAUSED') } else if (last.by === 'nexus' && !leftOff(key) && !asks) expect(state, at).toBe('ENABLED')
    }
  }
  // What a person switched off is never switched on by Nexus, only by a press of a person after it.
  const against = async () => {
    for (const [i, w] of shop.was.entries()) {
      if (w.by !== 'nexus' || w.to !== 'ENABLED') continue
      const off = shop.was.slice(0, i).filter((q) => q.key === w.key).at(-1)!; if (off.by !== 'person' || pressed.get(w.key)?.some((t) => t >= off.at && t <= w.at)) continue
      expect(unseen(off) || (await underWay(w.key, off.at)), `${w.key}: a person switched it off ${new Date(off.at).toISOString()}, Nexus on ${new Date(w.at).toISOString()}\n${said.join('\n')}`).toBe(true)
    }
  }
  if (only) { for (let i = 0; i < 4; i++) { pass(12 * MINUTE); await inside(() => (i % 2 ? runLowBidWatchOnce() : job())); await send() } return against() }
  await quiet(); await right()
  // Nothing else was ever touched, and nothing was asked that is not on or off.
  expect(shop.sent.filter((q) => !(BRANDS as readonly string[]).includes(q.key) || !['PAUSED', 'ENABLED'].includes(q.to))).toEqual([]); expect(shop.state.get('man')).toBe('PAUSED')
  const notes = await inside(() => db().adsLimitPause.findMany({})) as Array<{ campaignId: string; month: string; pausedAt: Date; endedAt: Date | null; endedWhy: string | null; backWhy: string | null }>
  for (const q of notes.filter((a) => a.endedAt && (a.endedWhy === 'somebody_on' || a.endedWhy === 'stays_paused' || a.backWhy === 'person'))) expect(notes.filter((b) => b.campaignId === q.campaignId && b.month === q.month && b.pausedAt >= q.endedAt!), said.join('\n')).toEqual([])
  await against()

  // ── the next 1st: everything that Nexus paused is on again ──
  clock(next(monthNow())); const m = monthNow(); limits.set(m, 100); await limitOf(db(), m, 100); await quiet(); await right(); await against()
  // What waits for a person comes with their press.
  const rest = await open(); expect(rest.filter((q: { backWhy: string | null }) => q.backWhy !== 'not_sure')).toEqual([]); for (const q of rest) await back(q.campaignId); await send(); await quiet(); await right(); await against(); expect(await open()).toEqual([])
}
it.each(Array.from({ length: SEEDS }, (_, i) => FROM + i))('🔴 story %i', (seed) => story(seed))
it.each(Array.from({ length: NIGHTS }, (_, i) => FROM + i))('🔴 night %i', (seed) => story(seed, 'night'))
