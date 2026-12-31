/**
 * AX.9 — Dayparting cron. Every 15 min, for each enabled AdSchedule,
 * decide whether the campaign SHOULD be delivering right now (current
 * day×hour in the schedule's timezone falls inside an active window). If
 * the desired status differs from what we last applied, enqueue a
 * status change via the shipped write path (grace + audit + sync). Tracks
 * lastApplied to avoid churn. Sandbox-safe (writes short-circuit in sandbox).
 *
 * 1c — honours the account dial and its own caps (ads-engine-guard.ts): SUGGEST writes nothing new
 * but still lifts its own floors and multipliers; halted / OFF only floors bids, restores wait for
 * Resume; at most N changes a run and a day, one schedule's campaign never split.
 *
 * 2d (review 3.9) — it leaves alone what is not its own: the window-open restore lifts only a Rank &
 * Dayparting floor (2a's `isRankOwnedFloor`), the multiplier never enters, moves or leaves over a floor
 * (it would raise it), and leaving a multiplier window gives back only bids still at what the window set
 * (a person's in-window edit stays). Switching a schedule off or deleting it gives its multiplier back
 * (`giveBackMultiplier`).
 *
 * The bid before a multiplier is remembered on the keyword too (`baseBidFromCents`, as an hourly plan's ±% hour does it):
 * saved before the first bid moves, and forgotten only once Amazon holds it again. So a run cut off in the middle never
 * scales a scaled bid, the largest change per step never cuts a way back, a refused way back is asked again on the next
 * run, and a schedule that becomes an hourly plan hands its baselines to the plan (`handToPlan`).
 */

import cron from '../lib/cron/clustered.js'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { bulkUpdateAdTargetBids, isNotSent, PERSONS_TURN, updateAdTargetWithSync, type AdsActor } from '../services/advertising/ads-mutation.service.js'
import { recentBidWrites, waitBeforeRetry } from '../services/advertising/low-bid-memory.js'
import { finishStop, restoreCampaignBids, revertBaseBidDelta, stopsLeftOpen, suppressCampaignBids } from '../services/advertising/ads-bid-suppression.service.js'
import { isGoalMode } from './ad-rank-defend.job.js'
import { allowChange, engineGuardNote, nothingHeld, openEngineGuard, readEnginePosture, type EngineGuard, type EngineGuardReport } from '../services/advertising/ads-engine-guard.js'
import { isRankOwnedFloor } from '../services/advertising/rank-release.service.js'
import { isHeldLow, isLifting, isStopped } from '../services/advertising/normal-bid.js'
import { STOP_SOURCE_SELECT, noLowBidsWhy } from '../services/advertising/stop-truth.js'
import { asOne } from '../services/advertising/stop-writes-count.js'
import { brainOwnedCampaignIds } from '../services/advertising/bid-brain/live.js'
import { leverHeldNote, readLeverHolds, type LeverHeld } from '../services/advertising/brain/engine-skips.js'

// AU.3 — bid multiplier per window. A window can optionally carry a
// bidMultiplierPct (e.g. +30 to raise bids 30% during peak hours, -50 to
// cut them overnight). On window-enter we snapshot original bids + apply
// the multiplied bid; on window-exit we restore from the snapshot.
interface Window { days?: number[]; startHour?: number; endHour?: number; bidMultiplierPct?: number }

// Clock source: the DATABASE clock, not the container process clock — Railway cron containers have
// exhibited multi-hour clock skew that silently shifted every dayparting window. Sourcing "now" from
// Postgres makes window selection immune to container clock drift.
async function dbNow(): Promise<Date> {
  try {
    const rows = await prisma.$queryRaw<Array<{ now: Date }>>`SELECT now() as now`
    const n = rows?.[0]?.now
    if (n instanceof Date) return n
    if (n) return new Date(n as unknown as string)
  } catch { /* fall through to process clock */ }
  return new Date()
}

/** Current weekday (0=Sun..6=Sat) + hour (0-23) in a timezone. baseNow: authoritative clock (dbNow()). */
function nowInTz(tz: string, baseNow?: Date): { day: number; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(baseNow ?? new Date())
  const wk = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun'
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0'
  const dayIdx = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wk)
  let hour = parseInt(hourStr, 10) % 24
  if (Number.isNaN(hour)) hour = 0
  return { day: dayIdx < 0 ? 0 : dayIdx, hour }
}

export function shouldDeliver(windows: Window[], tz: string, baseNow?: Date): boolean {
  if (!Array.isArray(windows) || windows.length === 0) return true
  const { day, hour } = nowInTz(tz, baseNow)
  return windows.some((w) => {
    const days = w.days ?? [0, 1, 2, 3, 4, 5, 6]
    const start = w.startHour ?? 0
    const end = w.endHour ?? 24
    return days.includes(day) && hour >= start && hour < end
  })
}

/** The active window's bidMultiplierPct (first matching), or null if none. */
function activeMultiplier(windows: Window[], tz: string, baseNow?: Date): number | null {
  if (!Array.isArray(windows) || windows.length === 0) return null
  const { day, hour } = nowInTz(tz, baseNow)
  for (const w of windows) {
    const days = w.days ?? [0, 1, 2, 3, 4, 5, 6]
    const start = w.startHour ?? 0
    const end = w.endHour ?? 24
    if (days.includes(day) && hour >= start && hour < end && w.bidMultiplierPct != null) {
      return w.bidMultiplierPct
    }
  }
  return null
}

export type BidAction = 'enter' | 'transition' | 'exit' | 'none'
/**
 * RC2.TR0 — pure decision for the per-window bid multiplier (regression-tested).
 * enter: first time into a multiplier window (no base snapshot yet).
 * transition: already adjusted, but the active window's multiplier changed.
 * exit: was adjusted, now out of any multiplier window → restore base.
 */
export function bidAction(o: { inWindow: boolean; effMult: number | null; hasBase: boolean; appliedMult: number | null }): BidAction {
  if (o.inWindow && o.effMult != null && !o.hasBase) return 'enter'
  if (o.inWindow && o.effMult != null && o.hasBase && o.appliedMult !== o.effMult) return 'transition'
  if ((!o.inWindow || o.effMult == null) && o.hasBase) return 'exit'
  return 'none'
}

// ── The multiplier snapshot (AdSchedule.originalBids) ─────────────────────────────────────────────────────────────
// { [adTargetId]: base bid, __mult__: the multiplier applied, __set__: { [adTargetId]: the bid the window set } }.
// 2d — `__set__` is read back after the write, so it holds what landed (a campaign's max-change clamp can trim it).
// `__later__`: the keywords whose person's change was on its way when the window opened. That number is no base: it is read
// again on the next run, when the change has arrived or was stopped.
const MULT_KEY = '__mult__'
const SET_KEY = '__set__'
const LATER_KEY = '__later__'
export interface MultiplierSnapshot { base: Record<string, number>; mult: number | null; set: Record<string, number> | null; later?: string[] }

export function readSnapshot(stored: unknown): MultiplierSnapshot {
  const raw = (stored ?? {}) as Record<string, unknown>
  const base: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw)) if (k !== MULT_KEY && k !== SET_KEY && typeof v === 'number') base[k] = v
  const mult = typeof raw[MULT_KEY] === 'number' ? raw[MULT_KEY] as number : null
  const set = raw[SET_KEY] && typeof raw[SET_KEY] === 'object' ? raw[SET_KEY] as Record<string, number> : null
  const later = Array.isArray(raw[LATER_KEY]) ? (raw[LATER_KEY] as string[]) : []
  return { base, mult, set, ...(later.length ? { later } : {}) }
}

/** Under 5¢ a bid is switched off by its price: no hour switches it on. */
const scaled = (base: number, mult: number) => (base < 5 ? base : Math.max(5, Math.round(base * (1 + mult / 100))))

/**
 * 2d — the snapshot's targets the window still owns: those whose bid now (for a floored campaign, the bid its floor
 * remembers) is still what the window set. A bid that moved since is a person's (or another engine's) and stays.
 * A snapshot from before `__set__` falls back to the multiplied base; one with neither owns every target, as before.
 */
export function ownedTargets(snap: MultiplierSnapshot, now: Map<string, number | null>): string[] {
  return Object.keys(snap.base).filter((id) => {
    const want = snap.set?.[id] ?? (snap.mult != null ? scaled(snap.base[id], snap.mult) : null)
    return now.get(id) != null && (want == null || now.get(id) === want)
  })
}

const readBids = (ids: string[]) =>
  ids.length ? prisma.adTarget.findMany({ where: { id: { in: ids } }, select: { id: true, bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true } }) : Promise.resolve([])
type BidRow = Awaited<ReturnType<typeof readBids>>[number]
const expectedOf = (r: BidRow | undefined) => (r ? { expected: { bidCents: r.bidCents, suppressedFromBidCents: r.suppressedFromBidCents, baseBidFromCents: r.baseBidFromCents } } : {})

/**
 * Whose is each bid of the snapshot now?
 *   window   what the window set, or — it differs — nobody else set it: a change Amazon or the write gate did not take is put
 *            back in Nexus, and then the bid does not match although the window is the only one who moved it.
 *   person   the keyword's baseline is not the window's any more: a bid a person set inside the window is the normal bid
 *            (ads-mutation.service.ts, low-bid-memory.ts), and stays.
 *   other    another writer set the bid it has now (its write says so): it stays, as before.
 * A difference alone never says that a bid is somebody else's: the baseline behind it was deleted for that, and the bid the
 * window had raised stayed for good. A keyword with no baseline (a window entered by an older release) is judged by its bid.
 * A bid a stop still holds low (its give-back was refused) is judged by the bid it comes back to: the stop's 2¢ is nobody's.
 */
async function whoseBids(scheduleId: string, snap: MultiplierSnapshot, rows: readonly BidRow[], floored: boolean): Promise<{ window: BidRow[]; person: BidRow[]; other: BidRow[] }> {
  const out = { window: [] as BidRow[], person: [] as BidRow[], other: [] as BidRow[] }
  const now = new Map(rows.map((r) => [r.id, floored || isHeldLow(r) ? r.suppressedFromBidCents : r.bidCents]))
  const matches = new Set(ownedTargets(snap, now))
  for (const r of rows) {
    if (r.baseBidFromCents != null && r.baseBidFromCents !== snap.base[r.id]) out.person.push(r)
    else if (matches.has(r.id)) out.window.push(r)
    else if (r.baseBidFromCents == null) out.other.push(r)
    else (await setBySomebodyElse(r.id, now.get(r.id) ?? null, scheduleId) ? out.other : out.window).push(r)
  }
  return out
}
/** Another writer's bid stays as it is, so the baseline the window kept for it goes. */
async function leaveToOthers(other: readonly BidRow[]): Promise<void> {
  for (const r of other) if (r.baseBidFromCents != null) await prisma.adTarget.updateMany({ where: { id: r.id, bidCents: r.bidCents, baseBidFromCents: r.baseBidFromCents }, data: { baseBidFromCents: null } })
}
/** A write of this very bid by another actor, and none by the window's. */
async function setBySomebodyElse(adTargetId: string, cents: number | null, scheduleId: string): Promise<boolean> {
  if (cents == null) return false
  const writes = await prisma.adMutation.findMany({ where: { entityType: 'AD_TARGET', entityId: adTargetId, field: 'bid', intendedValue: String(cents) }, orderBy: { createdAt: 'desc' }, take: 20, select: { actor: true } })
  return writes.length > 0 && !writes.some((w) => w.actor === `automation:dayparting-${scheduleId}`)
}

/**
 * Apply `mult` to each base bid. The base and the multiplier are kept first (a run cut off after the bids moved, but
 * before it was written down, scaled them a second time), then the bids that landed. `read`: the rows the bases were read from.
 * A bid a person sets meanwhile is a new normal bid: that keyword waits, and the next run goes on from it (`laterBases`).
 */
async function applyMultiplier(scheduleId: string, base: Record<string, number>, mult: number, reason: string, read?: readonly BidRow[]): Promise<number> {
  await prisma.adSchedule.update({ where: { id: scheduleId }, data: { originalBids: { [MULT_KEY]: mult, ...base } } })
  // Not on a bid a stop still holds low: what the stop gives back is asked for by whoever asks its bids back.
  const rows = read ?? await readBids(Object.keys(base)), asRead = new Map(rows.map((r) => [r.id, r]))
  const moved = rows.filter((r) => r.baseBidFromCents != null && r.baseBidFromCents !== base[r.id]).map((r) => r.id)
  const low = new Set([...rows.filter(isHeldLow).map((r) => r.id), ...moved])
  // One whose way back from a stop is not over yet: what is asked for from now on is the window's bid.
  const onItsWay = new Set(rows.filter((r) => r.suppressedFromBidCents != null).map((r) => r.id))
  const entries = Object.entries(base).filter(([id]) => !low.has(id)).map(([adTargetId, b]) => ({ adTargetId, bidCents: scaled(b, mult), remember: { baseBidFromCents: b, ...(onItsWay.has(adTargetId) ? { suppressedFromBidCents: scaled(b, mult) } : {}) }, ...expectedOf(asRead.get(adTargetId)) }))
  const out = await bulkUpdateAdTargetBids({ entries, actor: `automation:dayparting-${scheduleId}` as AdsActor, reason, applyImmediately: true })
  // A bid the database could not save was not changed at all: what landed is not written down, so the next run goes on from
  // the saved bases, as after a run cut off (`cutOff`).
  if (moved.length || out.outcomes.some((o) => isNotSent(o) || o.changedSince)) {
    const later = [...moved, ...entries.filter((_, i) => out.outcomes[i]?.error === PERSONS_TURN || out.outcomes[i]?.changedSince).map((e) => e.adTargetId)]
    if (later.length) {
      const known = Object.fromEntries(Object.entries(base).filter(([id]) => !later.includes(id)))
      await prisma.adSchedule.update({ where: { id: scheduleId }, data: { originalBids: { [MULT_KEY]: mult, ...known, [LATER_KEY]: later } } })
    }
    return entries.length - out.failed
  }
  const landed = new Map((await readBids(Object.keys(base))).map((r) => [r.id, r.bidCents]))
  const set: Record<string, number> = {}
  for (const id of Object.keys(base)) { const b = landed.get(id); if (b != null) set[id] = b }
  await prisma.adSchedule.update({ where: { id: scheduleId }, data: { originalBids: { [MULT_KEY]: mult, ...base, [SET_KEY]: set } } })
  return entries.length - out.failed
}

/** The normal bids, as they are now, of the keywords that waited for a person's change when the window opened. */
async function laterBases(snap: MultiplierSnapshot): Promise<Record<string, number>> {
  return Object.fromEntries((await readBids(snap.later ?? [])).filter((r) => !isHeldLow(r)).map((r) => [r.id, r.baseBidFromCents ?? r.bidCents]))
}

/** The window's bids that did not land, written again as the window set them. Returns the bids written. Never throws. */
async function askWindowAgain(scheduleId: string, snap: MultiplierSnapshot, may: () => boolean): Promise<number> {
  try {
    const actor = `automation:dayparting-${scheduleId}` as AdsActor
    const rows = (await readBids(Object.keys(snap.base))).filter((r) => r.baseBidFromCents === snap.base[r.id] && snap.set![r.id] != null && !isHeldLow(r))
    const writes = await recentBidWrites('AD_TARGET', rows.map((r) => r.id))
    const due = rows.filter((r) => {
      const last = writes.get(r.id)?.[0]
      return !!last && (last.state === 'FAILED' || last.state === 'CANCELLED') && last.intendedCents === snap.set![r.id] && last.actor === actor && waitBeforeRetry(snap.set![r.id]!, writes.get(r.id)!) == null
    })
    if (!due.length || !may()) return 0
    let n = 0
    for (const r of due) {
      const res = await updateAdTargetWithSync({ adTargetId: r.id, patch: { bidCents: snap.set![r.id]! }, actor, reason: `bid multiplier ${snap.mult}% (asked again: it had not landed)`, applyImmediately: true, forceResync: true, ...expectedOf(r), remember: { baseBidFromCents: r.baseBidFromCents! } })
      if (res.ok) n++
    }
    return n
  } catch (e) { logger.warn('[dayparting] the window\'s bids that did not land could not be asked again', { scheduleId, error: (e as Error).message }); return 0 }
}

/**
 * Leave a multiplier: the targets the window still owns go back to their base. On a floored campaign (any owner) the
 * base goes into the floor's memory instead — Nexus only, nothing to Amazon, which keeps the floor — so whoever lifts
 * it returns to the base. Returns the bids written to Amazon, or null when it must wait (`mayWrite` false and not
 * floored). The snapshot is cleared once done; each bid's own baseline stays until Amazon holds it (revertBaseBidDelta),
 * so a way back that is refused is asked again on the next run (`leftoverBaselines`).
 */
async function leaveMultiplier(s: { id: string; campaignId: string }, snap: MultiplierSnapshot, floored: boolean, mayWrite: boolean, reason: string): Promise<number | null> {
  const ids = Object.keys(snap.base)
  const { window, person, other } = await whoseBids(s.id, snap, await readBids(ids), floored)
  // The bid from before the window, or the one a person set inside it (their own bid: nothing to write).
  const owned = [...window, ...person].map((r) => ({ id: r.id, base: r.baseBidFromCents ?? snap.base[r.id], was: r }))
  await leaveToOthers(other)
  if (floored) {
    for (const o of owned) {
      await prisma.adTarget.updateMany({ where: { id: o.id, suppressedFromBidCents: { not: null }, baseBidFromCents: o.was.baseBidFromCents }, data: { suppressedFromBidCents: o.base, baseBidFromCents: null } })
    }
    await prisma.adSchedule.updateMany({ where: { id: s.id }, data: { originalBids: {} } })
    logger.info('[dayparting] bid multiplier left while floored — restore will return to the base bids', { scheduleId: s.id, targets: owned.length, keptChangedInWindow: ids.length - owned.length })
    return 0
  }
  if (!mayWrite) return null
  // Only while nobody set another normal bid since it was read.
  for (const o of owned) if (o.was.baseBidFromCents == null) await prisma.adTarget.updateMany({ where: { id: o.id, bidCents: o.was.bidCents, baseBidFromCents: null }, data: { baseBidFromCents: o.base } })
  const n = owned.length ? await revertBaseBidDelta(s.campaignId, { actor: `automation:dayparting-${s.id}` as AdsActor, reason, only: 'AD_TARGET' }) : 0
  await prisma.adSchedule.updateMany({ where: { id: s.id }, data: { originalBids: {} } })
  logger.info('[dayparting] bid multiplier restored', { scheduleId: s.id, targets: n, keptChangedInWindow: ids.length - owned.length })
  return n
}

/**
 * A classic schedule that became an hourly plan (or whose campaign a product plan took) while its multiplier was on: the
 * hourly loop runs the campaign now, and it gives back a baseline it finds on a keyword. So a bid still at what the window
 * set gets its baseline (or, at a floor, the floor gets it as its memory), and the snapshot goes. No bid is written here.
 */
async function handToPlan(s: { id: string; campaignId: string }, snap: MultiplierSnapshot): Promise<number> {
  const rows = await readBids(Object.keys(snap.base))
  const low = new Set(ownedTargets(snap, new Map(rows.map((r) => [r.id, r.suppressedFromBidCents]))))
  const now = new Set(ownedTargets(snap, new Map(rows.map((r) => [r.id, r.bidCents]))))
  let handed = 0
  for (const r of rows) {
    if (r.baseBidFromCents != null || (!low.has(r.id) && !now.has(r.id))) continue
    await prisma.adTarget.updateMany({ where: { id: r.id, baseBidFromCents: null }, data: low.has(r.id) ? { suppressedFromBidCents: snap.base[r.id] } : { baseBidFromCents: snap.base[r.id] } })
    handed++
  }
  await prisma.adSchedule.updateMany({ where: { id: s.id }, data: { originalBids: {} } })
  logger.info('[dayparting] the bids before a multiplier handed to the hourly plan that runs the campaign now', { scheduleId: s.id, campaignId: s.campaignId, targets: handed })
  return handed
}

/** Baselines a window left on this campaign's keywords (a way back refused, or not landed yet). */
const leftoverBaselines = async (campaignId: string) =>
  (await prisma.adTarget.findMany({ where: { adGroup: { campaignId, bidsSuppressedAt: null }, baseBidFromCents: { not: null } }, select: { id: true }, take: 1 })).length > 0

/** At a floor now. */
const isFloored = async (campaignId: string) => {
  const c = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { bidsSuppressedAt: true } })
  return !!c && isStopped(c)
}

export interface MultiplierGiveBack { restored: number; deferred: boolean; why: string | null }

/**
 * 2d (review 3.9; left open by 2a) — a classic schedule switched off or deleted gives its bid multiplier back: the bids
 * still at the window's level return to their base, a bid a person changed in the window stays. While ads automation
 * is stopped the change would be refused, so it waits (`deferred`) and the snapshot stays: a switched-off schedule
 * keeps it on its row and the next run that may write gives it back (`runDaypartingOnce`). `guard` = the run's.
 */
export async function giveBackMultiplier(s: { id: string; campaignId: string; originalBids: unknown }, reason: string, guard?: EngineGuard): Promise<MultiplierGiveBack> {
  const snap = readSnapshot(s.originalBids)
  if (!Object.keys(snap.base).length) return { restored: 0, deferred: false, why: null }
  const g = guard ?? await openEngineGuard('dayparting')
  const permit = g.permit()
  const held = nothingHeld()
  let restored: number | null = 0
  try {
    const floored = await isFloored(s.campaignId)
    restored = await leaveMultiplier(s, snap, floored, !floored && allowChange(true, permit, held, 'restore'), reason)
  } catch (e) { logger.warn('[dayparting] multiplier give-back failed — kept for the next run', { scheduleId: s.id, error: (e as Error).message }); restored = null }
  g.settle(permit, restored ?? 0, held)
  return restored == null
    ? { restored: 0, deferred: true, why: held.restore ? `ads automation is stopped (${g.report().why})` : 'the give-back did not finish; the next run retries' }
    : { restored, deferred: false, why: null }
}

/** Why a multiplier give-back would wait right now (null = it would run): applied, campaign not floored, stopped. */
export async function multiplierWaitWhy(s: { campaignId: string; originalBids: unknown }): Promise<string | null> {
  if (!Object.keys(readSnapshot(s.originalBids).base).length || await isFloored(s.campaignId)) return null
  const { posture, why } = await readEnginePosture()
  return posture === 'stopped' ? `ads automation is stopped (${why})` : null
}

// BB-6 — `brainOwned`: classic schedules on a campaign the bid brain owns, left to the brain (one writer per campaign).
// ONE BRAIN AB-6 — `leverHeld`: schedules left because a product's brain owns (or the Owner holds) the campaign's ad-group
// default bids, per lever; `leverHoldsUnread`: who holds them could not be read (the write gate decided).
export interface DaypartingSummary { evaluated: number; changed: number; bidsAdjusted: number; /** Closed windows of campaigns that very low bids do not stop (stop-truth.ts). */ notStopped?: number; guard?: EngineGuardReport; brainOwned?: number; leverHeld?: LeverHeld; leverHoldsUnread?: boolean }

/** All bids first, then the percents of the places of the same campaigns (stop-places.ts). */
export async function runDaypartingOnce(): Promise<DaypartingSummary> {
  const { placesAfter } = await import('../services/advertising/stop-places.js')
  return placesAfter(daypartingRun)
}
async function daypartingRun(): Promise<DaypartingSummary> {
  // Goal-mode schedules (a baseline/window rank target) are owned by the
  // rank-defend loop — it sets placement bias + keeps the campaign serving.
  // Dayparting must skip them or the two crons fight (one pauses, one pushes).
  // The legacy windows stay intact but inert; drop defaultTargetKey to hand
  // control back to dayparting.
  // C3b — also skip campaigns governed by an enabled rank PLAN. A plan resolves its family
  // dynamically, so a plain (non-goal-mode) schedule sitting on a plan-governed campaign would
  // let dayparting floor/restore bids the rank plan is simultaneously holding — they'd fight.
  const planGoverned = new Set<string>()
  try {
    const plans = await prisma.productRankPlan.findMany({ where: { enabled: true }, select: { productId: true, marketplace: true, excludeCampaignIds: true } })
    if (plans.length) {
      const { resolveProductFamily } = await import('../services/advertising/ads-dayparting-refresh.service.js')
      for (const p of plans) {
        try {
          const fam = await resolveProductFamily({ parentProductId: p.productId, marketplace: p.marketplace })
          const excluded = new Set<string>(Array.isArray(p.excludeCampaignIds) ? (p.excludeCampaignIds as string[]) : [])
          for (const c of fam.campaigns ?? []) if (!excluded.has(c.id)) planGoverned.add(c.id)
        } catch { /* best-effort per plan */ }
      }
    }
  } catch { /* best-effort */ }

  const enabled = await prisma.adSchedule.findMany({ where: { enabled: true } })
  const classic = enabled.filter((s) => !isGoalMode(s.windows, s.defaultTargetKey) && !planGoverned.has(s.campaignId))
  for (const s of enabled.filter((x) => !classic.includes(x))) {
    const snap = readSnapshot(s.originalBids)
    if (!Object.keys(snap.base).length) continue
    try { await handToPlan(s, snap) } catch (e) { logger.warn('[dayparting] a multiplier could not be handed to the hourly plan — kept for the next run', { scheduleId: s.id, error: (e as Error).message }) }
  }
  // BID BRAIN BB-6 — a campaign the brain owns has one writer, the brain: its classic schedule is left alone.
  const brainOwned = await brainOwnedCampaignIds(classic.map((s) => s.campaignId))
  // ONE BRAIN AB-6 — and a campaign whose ad-group default bids a product's brain owns, or the Owner holds at his own
  // value: a schedule's floor and its give-back move the ad groups' default bids with the keywords', so the campaign is
  // left whole, as a bid brain campaign is (brain/engine-skips.ts). Read once per run; nothing unless a product is enrolled.
  const leverHolds = await readLeverHolds(classic.filter((s) => !brainOwned.has(s.campaignId)).map((s) => s.campaignId), { actor: 'automation:dayparting' }, 'dayparting')
  const schedules = classic.filter((s) => !brainOwned.has(s.campaignId) && !leverHolds.skip(s.campaignId, 'adGroupBids'))
  // 2d — classic schedules switched off while their multiplier was on, whose give-back had to wait (ads automation was
  // stopped): each row keeps its snapshot, and the first run that may write gives the bids back.
  const parked = (await prisma.adSchedule.findMany({ where: { enabled: false }, select: { id: true, campaignId: true, windows: true, defaultTargetKey: true, originalBids: true } }))
    .filter((s) => !isGoalMode(s.windows, s.defaultTargetKey) && Object.keys(readSnapshot(s.originalBids).base).length > 0)
  // Authoritative clock (DB) for all window checks this run — immune to container clock skew.
  const clockNow = await dbNow()
  let changed = 0
  let bidsAdjusted = 0
  let notStopped = 0 // a closed window of a campaign whose bids cannot go low (stop-truth.ts): its ads go on
  // 1c — the account dial and this engine's caps, read once per run. Each schedule's campaign asks for its permit
  // once, before its first write, so a campaign is never split.
  const guard = schedules.length || parked.length ? await openEngineGuard('dayparting') : null
  for (const s of schedules) {
    const inWindow = shouldDeliver((s.windows as Window[]) ?? [], s.timezone, clockNow)
    const desired = inWindow ? 'ENABLED' : 'PAUSED'
    const multiplier = activeMultiplier((s.windows as Window[]) ?? [], s.timezone, clockNow)
    const campaign = await prisma.campaign.findUnique({ where: { id: s.campaignId }, select: { status: true, bidsSuppressedAt: true, bidsGiveBackAt: true, bidsSuppressedBy: true, marketplace: true, ...STOP_SOURCE_SELECT } })
    if (!campaign) continue
    // W1-6 — the campaign's market: that market's own "most actions per run" (the ads strategy) counts its changes too.
    const permit = guard!.permit({ market: campaign.marketplace })
    const held = nothingHeld()
    const allow = (kind: 'forward' | 'floor' | 'restore') => allowChange(true, permit, held, kind)
    let writes = 0, less = 0
    // One change for the engine's own limits, however many bids it has (stop-writes-count.ts).
    const ofStop = (n: number): number => { less += n - asOne(n); return n }
    let floored = isStopped(campaign)

    // ── NP — never pause (Amazon algo disruption). Window OPEN: lift any no-pause
    // floor BEFORE the multiplier logic reads current bids, so 'enter' snapshots the
    // true base, not the 2¢ floor. ──
    // 1c — a give-back: never capped; while stopped it waits (the gate would refuse the raise after Nexus restored).
    // 2d — only a Rank & Dayparting floor (2a's owner rule): a person's, the out-of-stock check's or budget enforcement's
    // floor stays until its owner lifts it.
    // A floor lifted before whose bids are not all back at Amazon is asked again (restoreCampaignBids).
    if (inWindow && (isLifting(campaign) || (floored && isRankOwnedFloor(campaign.bidsSuppressedBy))) && allow('restore')) {
      try { writes += ofStop(await restoreCampaignBids(s.campaignId, { actor: `automation:dayparting-${s.id}` as AdsActor, reason: 'dayparting: window open → restore bids' })); changed++ } catch (e) { logger.warn('[dayparting] restore failed', { scheduleId: s.id, error: (e as Error).message }) }
      floored = await isFloored(s.campaignId)
    }

    // ── AU.3 / RC2.TR0 bid multiplier (enter / transition / exit) ───────
    // originalBids holds the TRUE base bids snapshotted on entry, plus a reserved
    // __mult__ key = the multiplier currently applied. Tracking the applied level
    // lets us re-apply from base when moving between two DIFFERENT multiplier
    // windows on the same day (e.g. +0% morning → +50% evening) — without it the
    // bids stuck at the first level. (The snapshot's shape: `readSnapshot`.)
    const snap = readSnapshot(s.originalBids)
    // 2d — a multiplier is on while `__mult__` is set, even when every bid in it has become a person's (a transition
    // dropped them all): otherwise the next run would enter again and scale the bids they set.
    const hasBase = Object.keys(snap.base).length > 0 || snap.mult != null
    // 0 / undefined multiplier behaves like "no adjustment".
    const effMult = (multiplier == null || multiplier === 0) ? null : multiplier
    const action = bidAction({ inWindow, effMult, hasBase, appliedMult: snap.mult })
    // The last run was cut off before it wrote down what landed: the same window goes on from the saved bases.
    const cutOff = action === 'none' && inWindow && effMult != null && (Object.keys(snap.base).length > 0 || !!snap.later) && !snap.set

    // 1c — entering or moving between multiplier windows is a new change (capped; withheld under SUGGEST and while
    // stopped, where the gate would refuse it after Nexus changed its bids); leaving one gives its own change back.
    // 2d — never over a floor (anyone's, or its own while that restore waits): entering would snapshot the floor as the
    // base, and entering or moving would raise floored bids. Both wait until the floor is lifted.
    if (action === 'enter' && !floored) {
      // ENTER a multiplier window: snapshot base bids + apply scaled.
      // W1-6b — not the targets of an ad group floored on its own (a product over its cap): scaling them would lift it.
      const targets = await prisma.adTarget.findMany({
        where: { status: 'ENABLED', isNegative: false, adGroup: { campaignId: s.campaignId, bidsSuppressedAt: null } },
        select: { id: true, bidCents: true, baseBidFromCents: true, suppressedFromBidCents: true },
      }).then((rows) => rows.filter((t) => !isHeldLow(t)))
      if (targets.length > 0 && allow('forward')) {
        try {
          // From the bid before any window: one whose way back has not landed yet still remembers it.
          const n = await applyMultiplier(s.id, Object.fromEntries(targets.map((t) => [t.id, t.baseBidFromCents ?? t.bidCents])), effMult, `bid multiplier ${effMult >= 0 ? '+' : ''}${effMult}%`, targets)
          bidsAdjusted += n; writes += n
          logger.info('[dayparting] bid multiplier applied', { scheduleId: s.id, multiplier: effMult, targets: n })
        } catch (e) { logger.warn('[dayparting] bid multiply failed', { scheduleId: s.id, error: (e as Error).message }) }
      }
    } else if (cutOff && !floored && allow('forward')) {
      const rows = await readBids(Object.keys(snap.base))
      // Not reached yet, put back since, or the window's own; a bid another writer set since stays, as at a change of the window.
      const atBase = (r: BidRow) => r.bidCents === snap.base[r.id] && (r.baseBidFromCents ?? r.bidCents) === snap.base[r.id]
      const { window, other } = await whoseBids(s.id, snap, rows.filter((r) => !atBase(r)), false)
      const mine = [...rows.filter(atBase), ...window]
      try {
        await leaveToOthers(other)
        const n = await applyMultiplier(s.id, { ...Object.fromEntries(mine.map((r) => [r.id, snap.base[r.id]])), ...(await laterBases(snap)) }, effMult!, `bid multiplier ${effMult! >= 0 ? '+' : ''}${effMult}% (finished)`)
        bidsAdjusted += n; writes += n
      } catch (e) { logger.warn('[dayparting] bid multiply not finished', { scheduleId: s.id, error: (e as Error).message }) }
    } else if (action === 'transition' && !floored && allow('forward')) {
      // TRANSITION between two multiplier windows: re-apply from base at new level. 2d — only to the bids the window
      // still owns; a bid a person changed in the window leaves the snapshot and stays as they set it.
      const { window, other } = await whoseBids(s.id, snap, await readBids(Object.keys(snap.base)), false), owned = window.map((r) => r.id)
      try {
        await leaveToOthers(other)
        const n = await applyMultiplier(s.id, { ...Object.fromEntries(owned.map((id) => [id, snap.base[id]])), ...(await laterBases(snap)) }, effMult, `bid multiplier ${effMult >= 0 ? '+' : ''}${effMult}% (transition)`)
        bidsAdjusted += n; writes += n
        logger.info('[dayparting] bid multiplier transitioned', { scheduleId: s.id, from: snap.mult, to: effMult, targets: n })
      } catch (e) { logger.warn('[dayparting] bid transition failed', { scheduleId: s.id, error: (e as Error).message }) }
    } else if (action === 'exit') {
      // EXIT: restore base bids — 2d: only those still at what the window set. 1c — already floored (the floor landed
      // while this exit waited, or someone else floored it): pushing the base now would lift the floor, so the base
      // becomes what the restore returns to instead (Nexus only; `leaveMultiplier`).
      try {
        const n = await leaveMultiplier(s, snap, floored, !floored && allow('restore'), 'bid multiplier restore')
        if (n) { bidsAdjusted += n; writes += n }
      } catch (e) { logger.warn('[dayparting] bid restore failed', { scheduleId: s.id, error: (e as Error).message }) }
    } else if (action === 'none' && inWindow && snap.set && !floored) {
      // Inside the window: a bid Amazon or the write gate did not take is asked again (waitBeforeRetry says when).
      const n = await askWindowAgain(s.id, snap, () => allow('forward'))
      bidsAdjusted += n; writes += n
    } else if (action === 'none' && !hasBase && !floored && (await leftoverBaselines(s.campaignId)) && allow('restore')) {
      // The last window's way back was refused or did not land: asked again.
      try {
        const n = await revertBaseBidDelta(s.campaignId, { actor: `automation:dayparting-${s.id}` as AdsActor, reason: 'bid multiplier restore, asked again', only: 'AD_TARGET' })
        bidsAdjusted += n; writes += n
      } catch (e) { logger.warn('[dayparting] bid restore failed', { scheduleId: s.id, error: (e as Error).message }) }
    }

    // ── NP — window CLOSED: floor bids instead of pausing. The 'exit' branch above
    // has already restored base bids, so we snapshot + floor the true base. ──
    // 1c — a floor: the one new change allowed while stopped; capped like any other. If the exit above was held
    // (stopped), this floor remembers the multiplied bids; the next run's exit moves the base into that memory.
    // Closed already: a bid still above the stop (one the database could not save, a keyword added since) comes down.
    if (!inWindow && isStopped(campaign) && isRankOwnedFloor(campaign.bidsSuppressedBy) && (await stopsLeftOpen([s.campaignId]).catch(() => new Set<string>())).has(s.campaignId) && allow('floor')) {
      try { writes += ofStop(await finishStop(s.campaignId, { actor: `automation:dayparting-${s.id}` as AdsActor, reason: 'dayparting: window closed, a bid was still above the stop' })) } catch (e) { logger.warn('[dayparting] a stop could not be finished', { scheduleId: s.id, error: (e as Error).message }) }
    }
    if (!inWindow && !isStopped(campaign) && noLowBidsWhy(campaign)) notStopped++
    else if (!inWindow && !isStopped(campaign) && allow('floor')) {
      try { writes += ofStop(await suppressCampaignBids(s.campaignId, { actor: `automation:dayparting-${s.id}` as AdsActor, reason: 'dayparting: window closed → bids floored (no-pause)' })); changed++ } catch (e) { logger.warn('[dayparting] suppress failed', { scheduleId: s.id, error: (e as Error).message }) }
    }
    guard!.settle(permit, writes, held, writes - less)
    // SYNC.1 — a PAUSED campaign is left PAUSED. Twin of the block removed from ad-rank-defend:
    // it re-enabled any paused campaign under a schedule and pushed that to Amazon, which meant an
    // operator pausing in Seller Central was overridden within a tick. Worse here than there — it
    // sat outside the `inWindow` check, so it resumed a campaign even while the window was CLOSED
    // and this job had just floored its bids. Dayparting expresses "off" as a bid floor (the
    // suppress call above); campaign state is not its lever.

    await prisma.adSchedule.update({ where: { id: s.id }, data: { lastApplied: desired, lastEvaluatedAt: new Date() } })
  }
  for (const s of parked) {
    const r = await giveBackMultiplier(s, 'bid multiplier given back — its schedule is switched off', guard!)
    if (r.restored) { changed++; bidsAdjusted += r.restored }
  }
  logger.info('[dayparting] tick', { evaluated: schedules.length, changed, bidsAdjusted, ...(notStopped ? { notStopped } : {}) })
  return {
    evaluated: schedules.length, changed, bidsAdjusted, ...(notStopped ? { notStopped } : {}), ...(guard ? { guard: guard.report() } : {}), ...(brainOwned.size ? { brainOwned: brainOwned.size } : {}),
    ...(leverHolds.total() ? { leverHeld: leverHolds.counts() } : {}), ...(leverHolds.unread ? { leverHoldsUnread: true } : {}),
  }
}

/** 1c — the run's summary line: the counts, plus what the dial or the caps held back (nothing extra on a normal run). */
export function daypartingSummaryLine(r: DaypartingSummary): string {
  return `evaluated=${r.evaluated} changed=${r.changed}${r.notStopped ? ` not-stopped=${r.notStopped} (Brands and Display: very low bids do not stop them)` : ''}${engineGuardNote(r.guard)}${r.brainOwned ? ` brain-owned=${r.brainOwned} (the bid brain runs them)` : ''}${leverHeldNote(r.leverHeld, r.leverHoldsUnread)}`
}

export async function runDaypartingCron(): Promise<void> {
  try { await recordCronRun('ad-dayparting', async () => daypartingSummaryLine(await runDaypartingOnce())) }
  catch (err) { logger.error('ad-dayparting cron failure', { error: err instanceof Error ? err.message : String(err) }) }
}

let task: ReturnType<typeof cron.schedule> | null = null
let running = false // C3 — overlap guard: a slow tick must not run concurrently with the next
export function startDaypartingCron(): void {
  if (task) return
  task = cron.schedule('*/15 * * * *', async () => {
    if (running) { await logger.warn('[ad-dayparting] previous tick still in flight — skipping this run'); return }
    running = true
    await runDaypartingCron().finally(() => { running = false })
  })
  logger.info('ad-dayparting cron scheduled (*/15 * * * *)')
}
