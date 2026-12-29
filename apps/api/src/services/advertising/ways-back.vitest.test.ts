/**
 * Every way in which a low bid is on its way back, or an hour's own bid is on its way, at one moment: what waits in the queue, what was refused, what a second
 * stop or a server that ended came between. Six and a half hours later each bid is its own number again, at Amazon and in Nexus. One account lives all of them at the
 * same time: the hourly job, the classic schedules, the watch, the queue, the ads worker and the write gate are the real ones; Amazon is a map
 * (test-support/low-bid-calendar.ts). All names and amounts are made up.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { amazonMock, closeWorld, db, dbMock, inside, openWorld, queueMock, world } from '../../test-support/low-bid-world.js'
import { MINUTE, campaign, clockAt, emptyAccount, keyword, liveServer, rows, wish } from '../../test-support/low-bid-calendar.js'

const life = vi.hoisted(() => ({ endsIn: -1, over: false }))
vi.mock('../../db.js', async () => {
  const { default: real } = await dbMock() as { default: Record<PropertyKey, unknown> }
  const alive = (ask: (...a: unknown[]) => unknown) => (...a: unknown[]) => {
    if (life.over || (life.endsIn >= 0 && life.endsIn-- === 0)) { life.over = true; return Promise.reject(new Error('process ended')) }
    if (vi.isFakeTimers()) vi.setSystemTime(Date.now() + 1)
    return ask(...a)
  }
  return { default: new Proxy({}, { get: (_t, model) => {
    const table = real[model]
    if (typeof table === 'function') return alive(table as never)
    return !table || typeof table !== 'object' ? table : new Proxy({}, { get: (_m, p) => { const ask = Reflect.get(table, p); return typeof ask === 'function' ? alive(ask.bind(table)) : ask } })
  } }) }
})
vi.mock('../../lib/queue.js', () => queueMock())
vi.mock('./ads-automation-notify.service.js', async (o) => ({ ...(await o<object>()), notifyAutomation: async () => 1 }))
vi.mock('./ads-api-client.js', (original) => amazonMock(original as never))
vi.setConfig({ testTimeout: 30_000 })

const { runRankDefendCron } = await import('../../jobs/ad-rank-defend.job.js')
const { runDaypartingOnce } = await import('../../jobs/ad-dayparting.job.js')
const { runLowBidWatchOnce } = await import('../../jobs/ads-low-bid-watch.job.js')
const { drainAdsSyncOnce } = await import('../../workers/ads-sync.worker.js')
const { saveRankScheduleGroup } = await import('./ads-create.service.js')
const { updateAdTargetWithSync } = await import('./ads-mutation.service.js')
const { inPersonsWindow } = await import('./person-window.js')
const S = await import('./ads-bid-suppression.service.js')

const T0 = Date.parse('2026-12-29T08:00:00Z')
const BUDGET = 'automation:budget-manager-cron', STOCK = 'automation:retail-guard', PERSON = 'user:u-1'
const BUSY = 'HTTP 503 service busy', NEVER = 'amazon_rejected: [{"errorType":"rangeError","errorValue":{"rangeError":{"reason":"TOO_LOW","message":"bid is out of range"}}}]'
type Ev = { m: number; id: string; run: () => Promise<unknown> }
let clock = 0
const at = (m: number) => { clock = m; clockAt(T0 + m * MINUTE) }
const drain = () => inside(() => drainAdsSyncOnce(2_000))
const his = (a: string) => (a === PERSON ? { manual: true } : {})
const stop = (id: string, a: string, over: object = {}) => inside(() => S.suppressCampaignBids(id, { actor: a as never, reason: 'test', ...his(a), ...over }))
const lift = (id: string, a: string, over: object = {}) => inside(() => S.restoreCampaignBids(id, { actor: a as never, ...his(a), ...over }))
const refuse = (id: string, why: string | null, only?: string) => { for (const r of rows.filter((x) => x.campaignId === id && (!only || x.id === only))) why ? world.refuses.set(r.external, why) : world.refuses.delete(r.external) }
const gate = (id: string, open: boolean) => inside(() => db().campaign.update({ where: { id }, data: { liveBidWritesEnabled: open } }))
const DAYS = [0, 1, 2, 3, 4, 5, 6]
const plan = (id: string, targetKey: string, startHour: number, endHour: number) => inside(() => saveRankScheduleGroup({ name: id, campaignIds: [id], windows: [{ days: DAYS, startHour, endHour, targetKey }], defaultTargetKey: 'hold', timezone: 'UTC', enabled: true, userId: PERSON } as never))
const classic = (id: string, windows: object[]) => inside(() => db().adSchedule.create({ data: { campaignId: id, name: id, enabled: true, timezone: 'UTC', windows } as never }))
const FULLDAY = (mult: number, from: number, to: number) => [{ startHour: 0, endHour: from }, { startHour: from, endHour: to, bidMultiplierPct: mult }, { startHour: to, endHour: 24 }].filter((w) => w.startHour < w.endHour)
/** A give-back as the release before `lowBid` left it: the real rows of a lift without that word, and nothing remembered. `mark`: what it left of the stop. */
const lone = async (id: string, by: string, mark: 'off' | 'on' | string) => {
  await lift(id, by)
  await inside(async () => {
    const mine = rows.filter((r) => r.campaignId === id).map((r) => r.id); let n = 0
    for (const q of await db().outboundSyncQueue.findMany({ where: { syncStatus: 'PENDING' } })) {
      const { lowBid, ...payload } = q.payload as { entityId: string; lowBid?: string }
      if (lowBid !== 'back' || !mine.includes(payload.entityId)) continue
      await db().outboundSyncQueue.update({ where: { id: q.id }, data: { payload: payload as never } }); n++
    }
    if (n !== mine.length) throw new Error(`lone: ${n} of ${mine.length} rows`)
    await db().adGroup.updateMany({ where: { campaignId: id }, data: { suppressedFromBidCents: null } }); await db().adTarget.updateMany({ where: { adGroup: { campaignId: id } }, data: { suppressedFromBidCents: null } })
    const none = { bidsSuppressedAt: null, bidsSuppressedBy: null, bidsSuppressedFloorCents: null, bidsGiveBackAt: null, bidsGiveBackBy: null }
    await db().campaign.update({ where: { id }, data: mark === 'off' ? none : { ...none, bidsSuppressedAt: new Date(), bidsSuppressedBy: mark === 'on' ? by : mark, bidsSuppressedFloorCents: 2 } })
  })
}
const ends = async (n: number, work: () => Promise<unknown>) => { life.endsIn = n; await work().catch(() => undefined); life.endsIn = -1; life.over = false }
const brainBack = (id: string) => inside(() => updateAdTargetWithSync({ adTargetId: `${id}-k1`, patch: { bidCents: wish.get(`${id}-k1`)! }, actor: 'automation:bid-brain' as never, force: true, applyImmediately: true, lowBid: 'brain-back' } as never))
/** The Brain's own floor and its way back, as its run writes them (live-writer.ts, shadow.ts rememberFloors): the bid before is kept with the floor, and forgotten as the way back is sent. */
const brainFloor = (id: string) => inside(async () => { await updateAdTargetWithSync({ adTargetId: `${id}-k1`, patch: { bidCents: 2 }, actor: 'automation:bid-brain' as never, force: true, applyImmediately: true } as never); await db().adTarget.update({ where: { id: `${id}-k1` }, data: { suppressedFromBidCents: wish.get(`${id}-k1`)! } }) })
const brainReturns = (id: string) => inside(async () => { await brainBack(id); await db().adTarget.updateMany({ where: { id: `${id}-k1`, bidCents: { gt: 2 } }, data: { suppressedFromBidCents: null } }) })
const person = (id: string, cents: number, k = 'k1') => inside(() => updateAdTargetWithSync({ adTargetId: `${id}-${k}`, patch: { bidCents: cents }, actor: PERSON as never, manual: true, stopWindow: 'person' } as never))

interface Case { what: string; bids?: [number, number, number]; before: Array<[number, (id: string) => Promise<unknown> | void]>; after?: Array<[number, (id: string) => Promise<unknown> | void]>; own?: Record<string, number> }
const B = (m: number): [number, (id: string) => Promise<unknown>] => [m, (id) => stop(id, BUDGET)]
const L = (m: number, a = BUDGET): [number, (id: string) => Promise<unknown>] => [m, (id) => lift(id, a)]
const CASES: Record<string, Case> = {
  s01: { what: 'engine lifted, at once', before: [B(-180), L(0)] },
  s02: { what: 'a person lifted, 20 seconds', before: [[-180, (id) => stop(id, PERSON)], [0, (id) => inside(() => inPersonsWindow({ stopWindow: 'person' }, () => S.restoreCampaignBids(id, { actor: PERSON as never, manual: true })))]] },
  s03: { what: 'lifted with the 5 minutes to stop it', before: [B(-180), [-3, (id) => lift(id, BUDGET, { applyImmediately: false })]] },
  s04: { what: 'the stock check lifted', before: [[-180, (id) => stop(id, STOCK)], L(0, STOCK)] },
  s05: { what: 'one ad group stopped and lifted alone', before: [[-180, (id) => inside(() => S.suppressAdGroupBids(`${id}-g`, { actor: BUDGET as never }))], [0, (id) => inside(() => S.restoreAdGroupBids(`${id}-g`, { actor: BUDGET as never }))]] },
  s06: { what: 'the low hours of a plan end at this moment', before: [[-181, (id) => plan(id, 'min', 0, 8)]] },
  s07: { what: 'lifted, Amazon busy until +30', before: [B(-180), [-40, (id) => refuse(id, BUSY)], L(-40)], after: [[30, (id) => refuse(id, null)]] },
  s08: { what: 'lifted, refused by the write gate until +5', before: [B(-180), [-50, (id) => gate(id, false)], L(-50)], after: [[5, (id) => gate(id, true)]] },
  s09: { what: 'lifted, one keyword refused by Amazon itself until +5', before: [B(-180), [-30, (id) => refuse(id, NEVER, `${id}-k2`)], L(-30)], after: [[5, (id) => refuse(id, null)]] },
  s10: { what: 'lifted, and stopped again by the same, both before it left', before: [B(-180), L(0), B(0)], after: [L(180)] },
  s11: { what: 'lifted, and stopped by a person, both before it left', before: [B(-180), L(0), [0, (id) => stop(id, PERSON)]], after: [L(180, PERSON)] },
  s12: { what: 'lifted, and stopped a minute later, before it left', before: [B(-180), L(0)], after: [[1, (id) => stop(id, STOCK)], L(180, STOCK)] },
  s13: { what: 'two stops on, the first lifted at this moment', before: [B(-180), [-170, (id) => stop(id, STOCK)], L(0)], after: [L(180, STOCK)] },
  s14: { what: 'a lone row, its mark taken away', before: [B(-180), [0, (id) => lone(id, BUDGET, 'off')]] },
  s15: { what: 'a lone row, its mark still on', before: [B(-180), [0, (id) => lone(id, BUDGET, 'on')]], after: [L(180)] },
  s16: { what: 'a lone row, a second stop on', before: [B(-180), [0, (id) => lone(id, BUDGET, STOCK)]], after: [L(180, STOCK)] },
  s17: { what: 'a lone row, Amazon busy until +60', before: [B(-180), [0, (id) => lone(id, BUDGET, 'off')], [0, (id) => refuse(id, BUSY)]], after: [[60, (id) => refuse(id, null)]] },
  s18: { what: 'a lone row, refused by the gate until +60', before: [B(-180), [0, (id) => lone(id, BUDGET, 'off')], [0, (id) => gate(id, false)]], after: [[60, (id) => gate(id, true)]] },
  s19: { what: 'a lone row, its mark on, refused by the gate until +60', before: [B(-180), [0, (id) => lone(id, BUDGET, 'on')], [0, (id) => gate(id, false)]], after: [[60, (id) => gate(id, true)], L(180)] },
  s20: { what: 'a lone row, a second stop on, refused by the gate until +60', before: [B(-180), [0, (id) => lone(id, BUDGET, STOCK)], [0, (id) => gate(id, false)]], after: [[60, (id) => gate(id, true)], L(180, STOCK)] },
  s21: { what: 'the server ended early in a lift', before: [B(-180), [0, (id) => ends(14, () => lift(id, BUDGET))]] },
  s22: { what: 'the server ended late in a lift', before: [B(-180), [0, (id) => ends(60, () => lift(id, BUDGET))]] },
  s23: { what: 'the server ended in the middle of a stop', before: [[0, (id) => ends(45, () => stop(id, BUDGET))]], after: [L(180)] },
  s24: { what: 'the raise of an hour waits (8 to 10, +20 %)', before: [[-181, (id) => plan(id, 'up', 8, 10)]] },
  s25: { what: 'the raise of an hour waits, then a stop', before: [[-181, (id) => plan(id, 'up', 8, 10)], B(0)], after: [L(60)] },
  s26: { what: 'the raise of an hour waits, then a stop a minute later', before: [[-181, (id) => plan(id, 'up', 8, 10)]], after: [[1, (id) => stop(id, BUDGET)], L(180)] },
  s27: { what: 'a fixed bid of an hour waits in the middle of a stop (own bid 2)', bids: [2, 35, 60], before: [[-181, (id) => plan(id, 'fix', 8, 10)], B(-180)], after: [L(60)] },
  s28: { what: 'the end of an hour waits', before: [[-181, (id) => plan(id, 'up', 5, 8)]] },
  s29: { what: 'the end of an hour waits, then a stop', before: [[-181, (id) => plan(id, 'up', 5, 8)], B(0)], after: [L(60)] },
  s30: { what: 'the raise of a classic schedule waits', before: [[-181, (id) => classic(id, FULLDAY(20, 8, 10))]] },
  s31: { what: 'the end of a classic raise waits', before: [[-181, (id) => classic(id, FULLDAY(20, 5, 8))]] },
  s32: { what: 'a classic closed window ends', before: [[-181, (id) => classic(id, [{ startHour: 8, endHour: 24 }])]], own: {} },
  s33: { what: 'the raise of a classic schedule waits, then a stop', before: [[-181, (id) => classic(id, FULLDAY(20, 8, 10))], B(0)], after: [L(60)] },
  s34: { what: 'the give-back of the Brain waits', before: [[-15, brainFloor], [0, brainReturns]] },
  s35: { what: 'the give-back of the Brain waits in the middle of a stop', before: [[-181, brainFloor], B(-180), [0, brainReturns]], after: [L(180)] },
  s37: { what: 'a person set 45 on an own bid of 2, in a stop', bids: [40, 2, 60], before: [B(-180), [0, (id) => person(id, 45)]], after: [L(60)], own: { k1: 45 } },
  s38: { what: 'a person set 45 on a bid of 35, in a stop', before: [B(-180), [0, (id) => person(id, 45)]], after: [L(60)], own: { k1: 45 } },
  s39: { what: 'the raise of an hour, Amazon busy until +40', before: [[-181, (id) => plan(id, 'up', 8, 10)], [0, (id) => refuse(id, BUSY)]], after: [[40, (id) => refuse(id, null)]] },
  s40: { what: 'the raise of an hour, refused by the gate until +40', before: [[-181, (id) => plan(id, 'up', 8, 10)], [0, (id) => gate(id, false)]], after: [[40, (id) => gate(id, true)]] },
  s41: { what: 'the end of an hour, refused by the gate until +60', before: [[-181, (id) => plan(id, 'up', 5, 8)], [0, (id) => gate(id, false)]], after: [[60, (id) => gate(id, true)]] },
  s42: { what: 'the low hours of a plan end, a budget stop is on too', before: [[-182, (id) => plan(id, 'min', 0, 8)], B(-100)], after: [L(60)] },
  s43: { what: 'a keyword made in a stop at the low bid, 45 kept for its end', before: [B(-180), [0, async (id) => { await keyword(id, `${id}-k4`, 45); await inside(() => db().adTarget.update({ where: { id: `${id}-k4` }, data: { bidCents: 2, suppressedFromBidCents: 45 } })); world.amazon.set(`X-${id}-k4`, 2) }]], after: [L(60)] },
  s44: { what: 'a stop could not get one keyword down, and a person sets 80 there', before: [[-181, (id) => refuse(id, NEVER, `${id}-k2`)], B(-180), [-1, (id) => refuse(id, null)], [0, (id) => person(id, 80, 'k2')]], after: [L(60)], own: { k2: 80 } },
  s45: { what: 'in an hour until 10 a person set the number that the hour had made', before: [[-181, (id) => plan(id, 'up', 5, 10)], [-30, (id) => person(id, 42)]], own: { k1: 42 } },
  s46: { what: 'a person set 50 in the middle of an hour until 10', before: [[-181, (id) => plan(id, 'up', 5, 10)], [0, (id) => person(id, 50)]], own: { k1: 50 } },
  s47: { what: 'the Brain floored a keyword and gives it back; the gate refuses until +60, and the Brain is gone', before: [[-180, brainFloor], [0, brainReturns], [0, (id) => gate(id, false)]], after: [[60, (id) => gate(id, true)]] },
  s48: { what: 'the same, Amazon busy until +60', before: [[-180, brainFloor], [0, brainReturns], [0, (id) => refuse(id, BUSY)]], after: [[60, (id) => refuse(id, null)]] },
  s49: { what: 'the same, Amazon refuses the number until +5', before: [[-180, brainFloor], [0, brainReturns], [0, (id) => refuse(id, NEVER)]], after: [[5, (id) => refuse(id, null)]] },
  s50: { what: 'the same as the first, and a person sets the old number at +200', before: [[-180, brainFloor], [0, brainReturns], [0, (id) => gate(id, false)]], after: [[60, (id) => gate(id, true)], [200, (id) => person(id, 35)]] },
  s51: { what: 'the same as the first, and a person presses "Give bids back" of the campaign at +200', before: [[-180, brainFloor], [0, brainReturns], [0, (id) => gate(id, false)]], after: [[60, (id) => gate(id, true)], [200, (id) => lift(id, PERSON)]] },
}
const ids = Object.keys(CASES)
const failed: string[] = []
const quiet = async (what: string, work: () => Promise<unknown> | void) => { try { await work() } catch (e) { failed.push(`${clock} ${what}: ${(e as Error).message.slice(0, 160)}`) } }
async function minute(m: number, events: Ev[], send: boolean) {
  at(m)
  if (m % 15 === 0) { await quiet('hourly', () => inside(() => runRankDefendCron()) as Promise<unknown>); await quiet('classic', () => inside(() => runDaypartingOnce()) as Promise<unknown>) }
  for (const e of events.filter((x) => x.m === m)) await quiet(e.id, e.run)
  if (send) await quiet('drain', drain)
  if (((m % 15) + 15) % 15 === 7) { await quiet('watch', () => inside(() => runLowBidWatchOnce()) as Promise<unknown>); if (send) await quiet('drain', drain) }
}
const eventsOf = (of: 'before' | 'after'): Ev[] => ids.flatMap((id) => (CASES[id]![of] ?? []).map(([m, run]) => ({ m, id, run: async () => run(id) })))

/** What each bid was at Amazon, since the moment. */
const path: Record<string, string> = {}, never: string[] = []
beforeAll(async () => {
  liveServer(); await openWorld(); at(-185); await emptyAccount(['IT'])
  for (const [key, over] of [['hold', { biasPct: 20 }], ['min', { pause: true, floorBidCents: 2 }], ['up', { biasPct: 20, bidMode: 'deltaPct', bidDeltaPct: 20 }], ['fix', { biasPct: 20, bidMode: 'absolute', bidValueCents: 90 }]] as const) await inside(() => db().rankTarget.create({ data: { key, name: key, placement: 'PLACEMENT_TOP', ...over } as never }))
  for (const id of ids) { const [g, ...k] = CASES[id]!.bids ?? [40, 35, 60]; await campaign(id, 'IT', g, k) }
  const before = eventsOf('before'), after = eventsOf('after'), own = (m: number) => new Set([...before, ...after].map((e) => e.m)).has(m)
  for (let m = -182; m <= 0; m++) if (own(m) || [-180, -45, -30, -23, -15, 0].includes(m)) await minute(m, before, m < 0)
  // The moment: everything above waits. From here on nobody but the server and the hands named in `after` does anything.
  const look = (m: number) => { for (const r of rows) { const c = world.amazon.get(r.external)!; if (!path[r.id]?.endsWith(`:${c}`)) path[r.id] = `${path[r.id] ?? ''} ${m}:${c}`.trim() } }
  look(0)
  for (let m = 1; m <= 390; m++) {
    if (!(own(m) || m <= 3 || m % 15 === 0 || m % 15 === 7)) continue
    await minute(m, after, true); look(m)
    await inside(async () => {
      const all = [...(await db().adGroup.findMany()).map((g) => ({ id: g.id, bid: g.defaultBidCents, stop: g.suppressedFromBidCents, hour: g.baseBidFromCents })), ...(await db().adTarget.findMany()).map((t) => ({ id: t.id, bid: t.bidCents, stop: t.suppressedFromBidCents, hour: t.baseBidFromCents }))]
      for (const x of all) if (wish.get(x.id)! > 2 && ((x.stop != null && x.stop <= 2) || (x.hour != null && x.hour <= 2) || (x.bid <= 2 && x.stop == null && x.hour == null))) never.push(`${m} ${x.id} ${x.bid}/${x.stop}/${x.hour}`)
    })
  }
}, 420_000)
afterAll(async () => { vi.useRealTimers(); vi.unstubAllEnvs(); await closeWorld() }, 30_000)

describe('what waited at one moment, six and a half hours later', () => {
  it('no job failed, and at no moment was a bid of 2 cents without the memory of its own', () => { expect(failed).toEqual([]); expect(never).toEqual([]) })
  it.each(ids.map((id) => [CASES[id]!.what, id] as const))('%s', async (_what, id) => {
    const mine = rows.filter((r) => r.campaignId === id), own = (r: string) => CASES[id]!.own?.[r.slice(id.length + 1)] ?? wish.get(r)!
    const stands = await inside(async () => new Map([...(await db().adGroup.findMany({ where: { campaignId: id } })).map((g) => [g.id, [g.defaultBidCents, g.suppressedFromBidCents, g.baseBidFromCents]] as const), ...(await db().adTarget.findMany({ where: { adGroup: { campaignId: id } } })).map((t) => [t.id, [t.bidCents, t.suppressedFromBidCents, t.baseBidFromCents]] as const)]))
    expect(mine.map((r) => ({ id: r.id, amazon: world.amazon.get(r.external), nexus: stands.get(r.id), path: path[r.id] }))).toEqual(mine.map((r) => ({ id: r.id, amazon: own(r.id), nexus: [own(r.id), null, null], path: path[r.id] })))
    expect(await inside(() => db().campaign.findUniqueOrThrow({ where: { id }, select: { bidsSuppressedAt: true, bidsGiveBackAt: true } }))).toEqual({ bidsSuppressedAt: null, bidsGiveBackAt: null })
  })
})
