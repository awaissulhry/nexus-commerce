/**
 * NP — No-pause bid suppression.
 *
 * The user's study: PAUSING a campaign disrupts Amazon's optimisation algorithm and
 * causes re-learning delays. So the rank engine must NEVER set status=PAUSED. When it
 * would pause (a window's Pause target, out-of-stock, lost buy-box), it instead keeps
 * the campaign ENABLED and drops every bid to the floor (~2¢) — near-0 delivery with
 * no status change. The pre-suppression bid is remembered per row so it is restored
 * EXACTLY on resume.
 *
 * State: AdTarget.suppressedFromBidCents + AdGroup.suppressedFromBidCents hold each
 * prior bid; Campaign.bidsSuppressedAt is the fast "is suppressed" flag (+ idempotency).
 * Writes go through the same gated updateAd*WithSync helpers as every other actuation,
 * with force:true to bypass the 5¢ floor / change-clamp (this is a deliberate,
 * reversible, fully-logged system action — the audit trail records every move).
 *
 * ADS AUTONOMY W1-6b — an AD GROUP can be floored on its own (a product over its own monthly cap):
 * `suppressAdGroupBids` / `restoreAdGroupBids`, with the same memory on its default bid and targets
 * and its own owner (`AdGroup.bidsSuppressedAt` / `bidsSuppressedBy`). Ownership is kept both ways:
 * a campaign's restore, re-floor and base-bid move (any engine, or a person's restore) leave such an
 * ad group alone; and the ad group's owner, inside a campaign floored by anyone, only hands its
 * memory over to that campaign floor (whoever lifts the campaign floor puts the bids back).
 *
 * ADS AUTONOMY W3-3 — `lowerAdGroupBids` floors ONE ad group whose every product is out of stock, with the same memory
 * and ownership; `restoreAdGroupBids` gives it back. Never a pause, never a stock quantity. (A short ad group's step down
 * is a plain bid lowering with no floor markers, so every stop here still floors it: ads-stock.tools.ts.)
 *
 * FORGET LATE — lifting a stop takes its mark away at once (nothing holds the campaign: a new stop may come), but forgets no
 * bid when it queues the writes. The campaign carries `bidsGiveBackAt` instead, and each remembered bid goes only once Amazon
 * holds it again, `bidsGiveBackAt` with the last one (low-bid-memory.ts; the ads worker calls it). So a give-back that is
 * refused, fails or is cut off is asked again — by its owner's next run or by the quarter-hourly finish
 * (ads-low-bid-watch.service.ts) — and calling a restore again only asks for what is still missing. Going low, the mark
 * comes FIRST: a run cut off half-way reads as stopped, and a give-back still on its way stops at its next bid.
 * A second stop by another owner is kept beside the first (a STOP hold), and takes the mark when the first is lifted.
 *
 * PB-5b — a playbook START gives a build's planned bids back with `restoreCampaignBids(…, { planned })`: never above
 * the bid remembered, and a bid that left the floor since stays where it is (plannedGiveBack). Its STOP floors them again.
 */

import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { isNotSent, isPersonEdit, isSbSdCampaign, isStopOver, updateAdTargetWithSync, updateAdGroupWithSync, type AdsActor } from './ads-mutation.service.js'
import type { AdWriteEvidence } from './ads-evidence.js'
import { deltaBidCents } from './ads-placement-math.js'
import { checkAdsWriteGate, effectiveBidBounds, withStrategyBand, type BidBound } from './ads-write-gate.js'
import { queuedWriteLever } from './ads-authority-pins.js'
import { engineForActor } from './ads-engine-actors.js'
import { lastWishes, NO_MARK, STILL_THERE, bidFieldOf, closeGiveBack, giveBackStep, liftedBy, markOf, recentBidWrites, waitBeforeRetry, type BidEntity, type BidWrite } from './low-bid-memory.js'
import { gateSaysNo, wishesRefused, wishesRefusedBefore } from './refused-wish.js'
import { isHeldLow, isLifting, isStopped } from './normal-bid.js'
import { STOP_SOURCE_SELECT, noLowBidsWhy } from './stop-truth.js'
import { placesFollow } from './stop-places.js'
import { NO_LIMITS, bidSideWords, clampBid, clampToStrategy, limitWords, strategyBidReader, strategyWords, type BidHoldLog, type StrategyBidLimits } from './ads-strategy/bids.js'
import { brainOwnedCampaignIds } from './bid-brain/live.js'
// BID BRAIN pre-go-live — STOP_HOLD_KIND: a stop declared while another owner's stop holds the campaign's mark is kept as
// a campaign-wide BidHold of this kind (declareOwnedStop); the brain reads it as a stop (facts.ts).
import { declaredStopFloor, isPlanFloorMark, STOP_HOLD_KIND } from './bid-brain/facts.js'

/** Two actors that are one owner of a stop: the same string, or two names of one engine (the budget stop's cron and its button). */
export function sameStopOwner(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  if (a === b) return true
  const engine = engineForActor(a)
  return engine != null && engine === engineForActor(b)
}

/** What a give-back left behind: bids whose write was not accepted, and bids on their way to Amazon. */
export interface GiveBackOut {
  failed: number
  waiting: number
  /** Why the write gate would not take a bid, asked before it was written. */
  refused?: string
  /** Bids left for the next call: `limit` was reached. */
  later?: number
  /** A stop came back while the bids were on their way: the rest stays low, and it holds the campaign now. */
  stopped?: boolean
}
export const newGiveBackOut = (): GiveBackOut => ({ failed: 0, waiting: 0 })
/** The refusal of a give-back's write on a row a stop holds now (ads-mutation.service.ts). */
const STOPPED_AGAIN = 'stopped_again'

/** One bid of a campaign: an ad group's default, or a target's. */
interface BidRow { entity: BidEntity; id: string; adGroupId: string; bid: number; remembered: number | null; /** The hour's baseline, where the caller read it. */ base?: number | null }
type BidWriteOpts = Omit<Parameters<typeof updateAdTargetWithSync>[0], 'adTargetId' | 'patch'>

const writeBid = (r: Pick<BidRow, 'entity' | 'id'>, cents: number, opts: BidWriteOpts) =>
  r.entity === 'AD_GROUP'
    ? updateAdGroupWithSync({ adGroupId: r.id, patch: { defaultBidCents: cents }, ...opts })
    : updateAdTargetWithSync({ adTargetId: r.id, patch: { bidCents: cents }, ...opts })

/**
 * A loop reads all bids of a campaign, then writes them one by one. A bid a person sets in between is a new normal bid, and is
 * not to be lost under what the loop had read: each write names the row as it was read, and is refused (`changedSince`) when
 * the row is no longer that. Then the loop looks at the row again, from what it is now.
 */
const asRead = (r: BidRow) => ({
  ...(r.entity === 'AD_GROUP' ? { defaultBidCents: r.bid } : { bidCents: r.bid }), suppressedFromBidCents: r.remembered, ...(r.base !== undefined ? { baseBidFromCents: r.base } : {}),
})
const readAgain = async (r: BidRow): Promise<BidRow | undefined> => (r.entity === 'AD_GROUP'
  ? bidRows([await prisma.adGroup.findUnique({ where: { id: r.id }, select: { id: true, defaultBidCents: true, suppressedFromBidCents: true, baseBidFromCents: true } })].flatMap((g) => g ?? []), [])
  : bidRows([], [await prisma.adTarget.findUnique({ where: { id: r.id }, select: { id: true, adGroupId: true, bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true } })].flatMap((t) => t ?? [])))[0]
/** Save what a row goes back to, if it still is as it was read. */
const rememberOnRow = (r: BidRow, suppressedFromBidCents: number) => (r.entity === 'AD_GROUP'
  ? prisma.adGroup.updateMany({ where: { id: r.id, ...asRead(r) }, data: { suppressedFromBidCents } })
  : prisma.adTarget.updateMany({ where: { id: r.id, ...asRead(r) }, data: { suppressedFromBidCents } }))

/** Take back a memory saved for a low bid that was not written, if the row still is as it was read. */
const undoRemember = (r: BidRow, saved: number) =>
  r.entity === 'AD_GROUP'
    ? prisma.adGroup.updateMany({ where: { id: r.id, defaultBidCents: r.bid, suppressedFromBidCents: saved }, data: { suppressedFromBidCents: r.remembered } })
    : prisma.adTarget.updateMany({ where: { id: r.id, bidCents: r.bid, suppressedFromBidCents: saved }, data: { suppressedFromBidCents: r.remembered } })

/** A stop's memory reads the hour's baseline from now on, if the row still is as it was read. */
const handBaseline = (r: BidRow, cents: number) => {
  const was = { suppressedFromBidCents: r.remembered, baseBidFromCents: cents }, data = { suppressedFromBidCents: cents, baseBidFromCents: null }
  return r.entity === 'AD_GROUP'
    ? prisma.adGroup.updateMany({ where: { id: r.id, defaultBidCents: r.bid, ...was }, data })
    : prisma.adTarget.updateMany({ where: { id: r.id, bidCents: r.bid, ...was }, data })
}

/** Forget a memory only while the row still holds it at this bid: a stop that came back meanwhile keeps its own. */
const forgetOnRow = (r: Pick<BidRow, 'entity' | 'id'>, bid: number, was: { suppressedFromBidCents: number } | { baseBidFromCents: number }) => {
  const data = Object.fromEntries(Object.keys(was).map((k) => [k, null]))
  return r.entity === 'AD_GROUP'
    ? prisma.adGroup.updateMany({ where: { id: r.id, defaultBidCents: bid, ...was }, data })
    : prisma.adTarget.updateMany({ where: { id: r.id, bidCents: bid, ...was }, data })
}

/**
 * `neverAbove` — a lowest bid set since the stop would lift the bid above the one remembered. Then it is not given back by
 * itself (`blocked`): the remembered bid would be refused, and a higher one is a person's to choose.
 */
function notAbove(r: BidRow, back: { cents: number; reason: string }, reason: string, neverAbove: boolean | undefined): { cents: number; reason: string; blocked?: boolean } {
  return neverAbove && back.cents > (r.remembered as number) ? { cents: r.remembered as number, reason, blocked: true } : back
}

/** The recent writes of these bids (recentBidWrites), by row id. */
async function wishedOf(rows: readonly BidRow[]): Promise<(r: BidRow, cents: number) => Date | null> {
  const of = async (entity: BidEntity) => lastWishes(entity, rows.filter((r) => r.entity === entity).map((r) => r.id))
  const groups = await of('AD_GROUP'), targets = await of('AD_TARGET')
  return (r, cents) => { const w = (r.entity === 'AD_GROUP' ? groups : targets).get(r.id); return w?.cents === cents ? w.at : null }
}
async function writesOf(rows: readonly BidRow[]): Promise<(r: BidRow) => BidWrite[]> {
  const of = (entity: BidEntity) => rows.filter((r) => r.entity === entity).map((r) => r.id)
  const groups = await recentBidWrites('AD_GROUP', of('AD_GROUP'))
  const targets = await recentBidWrites('AD_TARGET', of('AD_TARGET'))
  return (r) => (r.entity === 'AD_GROUP' ? groups : targets).get(r.id) ?? []
}

/**
 * Lower these bids to a stop's bid. The bid before is saved first (`keep`: what the row remembers from then on) and again
 * in the same statement as the lower bid, so neither a crash nor a give-back that lands at that moment can leave a low bid
 * with nothing to go back to. One bid that fails never stops the rest. `retry`: a bid Amazon or the gate refused a moment
 * ago waits (waitBeforeRetry). A row that is no longer as it was read (asRead) is read again and lowered from its new bid: a
 * stop leaves no bid high.
 */
const LOOKS = 4
async function lowerBids(rows: readonly BidRow[], to: (r: BidRow) => number, keep: (r: BidRow) => number, opts: BidWriteOpts, how: { what: string; retry?: boolean }): Promise<{ moved: number; failed: number; waiting: number; refused: Set<string> }> {
  const out = { moved: 0, failed: 0, waiting: 0, refused: new Set<string>() }
  const writes = how.retry ? await writesOf(rows) : null
  for (const read of rows) {
    let r = read
    try {
      if (writes && waitBeforeRetry(to(r), writes(r))) { out.waiting++; continue }
      const lower = async () => {
        const remember = keep(r)
        if (r.remembered !== remember && !(await rememberOnRow(r, remember)).count) return null
        const res = await writeBid(r, to(r), { ...opts, lowBid: 'stop', remember: { suppressedFromBidCents: remember }, expected: asRead({ ...r, remembered: remember }) })
        return res.changedSince ? null : { remember, res }
      }
      let done = await lower(), low = false
      for (let look = 1; !done && !low && look < LOOKS; look++) {
        const now = await readAgain(r)
        low = !now || now.bid <= to(now) // gone, or low already
        if (!low) { r = now!; done = await lower() }
      }
      if (low) continue
      if (!done) throw new Error('the bid changed at every look')
      const { remember, res } = done
      if (res.ok) out.moved++
      else if (isStopOver(res)) {
        // Lifted while this ran: the rest is not this stop's to lower any more, and what was remembered for it goes again.
        if (r.remembered !== remember) await undoRemember(r, remember)
        logger.info(`[no-pause] ${how.what}: the stop was lifted meanwhile — the rest stays as it is`, { entity: r.entity, id: r.id, moved: out.moved })
        break
      } else { out.failed++; out.refused.add(r.id); logger.warn(`[no-pause] ${how.what}: a lower bid was not accepted`, { entity: r.entity, id: r.id, error: res.error }) }
    } catch (e) { out.failed++; out.refused.add(r.id); logger.warn(`[no-pause] ${how.what} threw — skipping`, { entity: r.entity, id: r.id, error: (e as Error).message }) }
  }
  return out
}

/**
 * Give these remembered bids back, as far as each still needs it (giveBackStep). Nothing is forgotten when a write is
 * queued, only when Amazon is proved to hold the bid, or the row is gone. `backOf` null (PB-5b): the bid left the floor since
 * and stays as it stands. One bid that fails never stops the rest; a stop that came back meanwhile does (each write looks at
 * the mark: ads-mutation.service.ts). `dryRun` counts the writes and makes none. `limit`: at most this many now.
 */
async function giveBackRows(
  rows: readonly BidRow[], backOf: (r: BidRow) => { cents: number; reason: string; blocked?: boolean } | null,
  opts: Omit<BidWriteOpts, 'reason'>, how: { what: string; left?: (r: BidRow) => void; dryRun?: boolean; limit?: number },
): Promise<GiveBackOut & { touched: number; written: number }> {
  const out: GiveBackOut & { touched: number; written: number } = { touched: 0, written: 0, failed: 0, waiting: 0 }
  const writes = await writesOf(rows), wished = await wishedOf(rows)
  const gone = how.dryRun ? new Set<string>() : await refusedBefore(rows)
  for (const r of rows) {
    if (gone.has(r.id)) { out.waiting++; continue } // what it remembers has changed: the next look asks for that
    if (out.written >= (how.limit ?? Infinity)) { out.later = (out.later ?? 0) + 1; out.waiting++; continue }
    const was = { suppressedFromBidCents: r.remembered as number }
    try {
      const back = backOf(r)
      if (!back) {
        const last = writes(r)[0]
        if (last && last.intendedCents === r.bid && giveBackStep({ bid: r.bid, want: r.bid, writes: [last] }).do === 'wait') { out.waiting++; continue }
        if (how.dryRun) continue
        await forgetOnRow(r, r.bid, was)
        how.left?.(r)
        continue
      }
      if (back.blocked && r.bid !== back.cents) { out.failed++; continue }
      const step = giveBackStep({ bid: r.bid, want: back.cents, writes: writes(r), wishedAt: wished(r, back.cents) })
      if (step.do === 'forget') { if (!how.dryRun) await forgetOnRow(r, r.bid, was); out.touched++; continue }
      if (step.do === 'wait') { out.waiting++; continue }
      out.written++
      if (how.dryRun) { out.touched++; continue }
      // Only while the row still remembers what was read: a wish of a person or a plan's normal bid that came since would be
      // forgotten with the older one that lands. The next look asks for the newer one.
      const res = await writeBid(r, back.cents, { ...opts, reason: back.reason, lowBid: 'back', expected: was, ...(step.resync ? { forceResync: true } : {}) })
      if (res.error === STOPPED_AGAIN) { out.stopped = true; break }
      if (res.changedSince) { out.waiting++; continue }
      if (res.ok) out.touched++
      if (res.ok && res.outboundQueueId) out.waiting++
      else if (res.ok && res.error === 'no_changes' && !(await landedMeanwhile(r, back.cents))) out.waiting++
      else if (res.ok || res.error === 'not_found') await forgetOnRow(r, back.cents, was)
      else {
        out.failed++
        logger.warn(`[no-pause] ${how.what} not accepted — the bid before is kept, asked again later`, { entity: r.entity, id: r.id, error: res.error })
        if (!isNotSent(res)) await wishesOf([r], res.error ?? 'refused')
      }
    } catch (e) { out.failed++; logger.warn(`[no-pause] ${how.what} threw — the bid before is kept, asked again later`, { entity: r.entity, id: r.id, error: (e as Error).message }) }
  }
  return out
}

/**
 * "Nothing to change": Nexus reads the bid already. Another give-back a moment ago wrote that copy, and its own write may
 * still be waiting, or be refused in a minute. So the memory goes only when Amazon is proved to hold the bid.
 */
async function landedMeanwhile(r: BidRow, cents: number): Promise<boolean> {
  const writes = (await recentBidWrites(r.entity, [r.id])).get(r.id) ?? []
  return giveBackStep({ bid: cents, want: cents, writes }).do === 'forget'
}

/** The way back of these bids was refused: a person's wish among them is not asked for again (refused-wish.ts). */
async function wishesOf(rows: ReadonlyArray<Pick<BidRow, 'entity' | 'id'>>, why: string): Promise<void> {
  for (const entity of ['AD_GROUP', 'AD_TARGET'] as const) {
    const ids = rows.filter((r) => r.entity === entity).map((r) => r.id)
    if (ids.length) await wishesRefused(entity, ids, why)
  }
}

/** Of these low bids: those whose memory still read a wish that was refused before this release, and went back now. */
async function refusedBefore(rows: readonly BidRow[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (const entity of ['AD_GROUP', 'AD_TARGET'] as const) {
    const ids = rows.filter((r) => r.entity === entity && r.remembered != null && r.bid < r.remembered).map((r) => r.id)
    if (ids.length) for (const id of await wishesRefusedBefore(entity, ids)) out.add(id)
  }
  return out
}

/** Refusals that are the campaign's or the account's: every bid of it would hear the same. Any other is one bid's. */
const REFUSES_ALL: ReadonlySet<string> = new Set(['env', 'connection', 'connection_writes', 'campaign_allowlist', 'daily_cap', 'automation_halted', 'authority_pin', 'ad_product_unsupported', 'brain_killed'])
/** At most this many bids of one kind are asked about before the rest is simply tried (the worker asks the gate for each). */
const MOST_QUESTIONS = 25

/**
 * Asked before a give-back (or a lowering) is tried AGAIN: would the write gate take it now? A stop button, a pin or a
 * campaign off the allowlist refuses every bid of the campaign alike, and asking with one write per bid every 15 minutes
 * would fill the queue and the change log (and trip the anomaly breaker) with refusals: `all`. A refusal of one bid — over a
 * value cap, a lock on the ad group's default bid — counts for that bid only (`rows`). The highest is asked first, ad groups
 * and targets apart: once one passes, the lower ones of its kind do too.
 */
async function gateRefusals(rows: ReadonlyArray<BidRow & { cents: number }>, campaign: { id: string; marketplace: string | null; type?: string | null; adProduct?: string | null }, opts: { actor: AdsActor; manual?: boolean; lowers?: boolean; dryRun?: boolean }): Promise<{ all?: string; rows: Map<string, string> }> {
  const refused = new Map<string, string>()
  if (isSbSdCampaign(campaign)) return { rows: refused }
  for (const entity of ['AD_GROUP', 'AD_TARGET'] as const) {
    const field = bidFieldOf(entity)
    for (const r of rows.filter((x) => x.entity === entity).sort((a, b) => b.cents - a.cents).slice(0, MOST_QUESTIONS)) {
      try {
        const gate = await checkAdsWriteGate({
          marketplace: campaign.marketplace, payloadValueCents: r.cents, campaignId: campaign.id, adGroupId: r.adGroupId, field, fields: [field],
          intendedValueCents: r.cents, isSuppression: opts.lowers === true, actor: opts.actor, manual: isPersonEdit(opts.manual, opts.actor), queueId: null,
          ...queuedWriteLever({ entityType: entity, entityId: r.id, fields: [field] }),
        })
        if (gate?.allowed !== false) break
        const why = `${gate.deniedAt}: ${gate.reason}`, all = REFUSES_ALL.has(gate.deniedAt)
        if (!opts.dryRun && !opts.lowers && gateSaysNo(gate.deniedAt)) await wishesOf(all ? rows : [r], gate.reason)
        if (all) return { all: why, rows: refused }
        refused.set(r.id, why)
      } catch (e) {
        logger.warn('[no-pause] the write gate could not be asked first — the worker asks it', { campaignId: campaign.id, error: (e as Error).message })
        break
      }
    }
  }
  return { rows: refused }
}

/**
 * BID BRAIN pre-go-live — on a campaign the brain owns, a stop always lands (it was lost while the brain's Min-bid floor
 * held the campaign's mark: `bidsSuppressedAt` was set, so the stop returned at once, and the hour's end gave the bids back):
 *   no mark, or the brain's own plan floor mark   the stop takes the mark (the keywords keep the memory the floor saved)
 *   the same owner's mark                         nothing to do
 *   another owner's stop on the mark              this stop is kept as a campaign-wide STOP hold (BidHold), so it outlives
 *                                                 the first; the brain reads both and applies the lowest floor (facts.ts)
 * No bid is written: the brain floors the bids.
 */
async function declareOwnedStop(campaignId: string, mark: { bidsSuppressedAt: Date | null; bidsSuppressedBy: string | null; bidsGiveBackAt?: Date | null }, floor: number, opts: { actor: AdsActor; reason?: string }): Promise<void> {
  if (!isStopped(mark) || isPlanFloorMark(mark.bidsSuppressedBy)) {
    await prisma.campaign.update({ where: { id: campaignId }, data: markOf(floor, opts.actor) })
  } else if (mark.bidsSuppressedBy !== opts.actor) await declareStopHold(campaignId, floor, opts)
  logger.info('[no-pause] stop declared on a campaign the bid brain owns — the brain floors its bids', { campaignId, floor, by: opts.actor, over: mark.bidsSuppressedBy })
}

/** A stop kept beside the one that holds the campaign's mark: a campaign-wide STOP hold, one per owner. */
async function declareStopHold(campaignId: string, floor: number, opts: { actor: AdsActor; reason?: string }): Promise<void> {
  const open = await prisma.bidHold.findFirst({ where: { campaignId, targetId: null, kind: STOP_HOLD_KIND, by: opts.actor, endedAt: null }, select: { id: true } })
  // #513 review — the floor this owner declared goes with it (`floorCents`): the brain applies that floor, not another.
  if (!open) await prisma.bidHold.create({ data: { campaignId, targetId: null, kind: STOP_HOLD_KIND, by: opts.actor, until: null, floorCents: floor, reason: (opts.reason ?? 'a stop').slice(0, 500) } })
}

/**
 * #513 review — a declared stop is never left without the campaign's mark, so every screen and tool that reads the mark
 * sees it, and its owner's lift ends it. When the mark is free — its owner lifted its stop, or the campaign leaves the
 * brain with none (enrollment.ts, op shadow / give-back) — the oldest stop still declared as a STOP hold takes it: its
 * owner, its floor and the time it was declared. That hold ends; the saved bids stay for that owner's lift. Any other hold
 * stays declared and takes the mark the same way on the next lift. Mark first, hold last: a run cut off between the two
 * leaves the stop in force twice, never lost. True when a stop took the mark.
 */
export async function handMarkToStopHold(campaignId: string, endedBy: string): Promise<boolean> {
  const hold = await prisma.bidHold.findFirst({
    where: { campaignId, targetId: null, kind: STOP_HOLD_KIND, endedAt: null },
    orderBy: { createdAt: 'asc' },
    select: { id: true, by: true, reason: true, floorCents: true, createdAt: true },
  })
  if (!hold) return false
  const floor = normaliseFloorCents(declaredStopFloor(hold))
  await prisma.campaign.update({ where: { id: campaignId }, data: markOf(floor, hold.by, hold.createdAt) })
  await prisma.bidHold.update({ where: { id: hold.id }, data: { endedAt: new Date(), endedBy } })
  logger.info('[no-pause] a stop still declared takes the campaign\'s mark — the bids stay at the floor', { campaignId, by: hold.by, floor, liftedBy: endedBy })
  return true
}

/** #513 review — the stops declared as STOP holds, per campaign (their owners). No query for no campaign. */
export async function openStopHolds(campaignIds: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (!campaignIds.length) return out
  const rows = await prisma.bidHold.findMany({ where: { campaignId: { in: [...campaignIds] }, targetId: null, kind: STOP_HOLD_KIND, endedAt: null }, select: { campaignId: true, by: true } })
  for (const r of rows) out.set(r.campaignId, [...(out.get(r.campaignId) ?? []), r.by])
  return out
}

/**
 * #513 review — a lift ends its owner's own declared stop; a person's lift (`manual`) ends every one. How many ended.
 * One engine's names are one owner (sameStopOwner): the budget stop its button declared is lifted by its cron.
 */
async function endStopHolds(campaignId: string, opts: { actor: AdsActor; manual?: boolean }): Promise<number> {
  const mine = opts.manual || engineForActor(opts.actor) == null ? null
    : [...new Set([opts.actor, ...((await openStopHolds([campaignId])).get(campaignId) ?? []).filter((by) => sameStopOwner(by, opts.actor))])]
  const ended = await prisma.bidHold.updateMany({ where: { campaignId, targetId: null, kind: STOP_HOLD_KIND, endedAt: null, ...(opts.manual ? {} : { by: mine ? { in: mine } : opts.actor }) }, data: { endedAt: new Date(), endedBy: opts.actor } })
  return ended?.count ?? 0
}

/** A person takes back the stops persons kept beside an engine's (keepSecondStop): the engine's own stays until it lifts it. How many ended. */
export async function endPersonsStopHolds(campaignId: string, endedBy: AdsActor): Promise<number> {
  return (await prisma.bidHold.updateMany({ where: { campaignId, targetId: null, kind: STOP_HOLD_KIND, endedAt: null, by: { startsWith: 'user:' } }, data: { endedAt: new Date(), endedBy } })).count
}

/** The lowest bid any stop in force on this campaign asks for: the mark's, or a STOP hold's beside it. */
export async function lowestStopFloor(campaignId: string, markFloorCents: number): Promise<number> {
  const holds = await prisma.bidHold.findMany({ where: { campaignId, targetId: null, kind: STOP_HOLD_KIND, endedAt: null }, select: { reason: true, floorCents: true } })
  return holds.reduce((low, h) => Math.min(low, normaliseFloorCents(declaredStopFloor(h))), markFloorCents)
}

/**
 * BID BRAIN BB-8 — a campaign the bid brain owns (bid-brain/live.ts: the env ceiling `live` and its enrollment LIVE or
 * HELD) is stopped and given back by DECLARING only. A stop sets its marks (who, at which floor) and writes no bid; the
 * brain, the campaign's one bid writer, floors the bids on its next run (its STOP / STOCK / PHASE / MIN-BID HOUR layers).
 * A give-back clears the marks and writes no bid; the brain puts the bids back on its next run, from the bid it had
 * before the stop toward its goal (decide.ts `restore`). So no restore memory is kept for an owned campaign, and one left
 * from before the campaign joined the brain is dropped when the stop lifts. Under any other ceiling nothing here changes
 * (no query: brainOwnedCampaignIds answers empty at once).
 */
async function ownedByBrain(campaignId: string | null | undefined): Promise<boolean> {
  if (!campaignId) return false
  return (await brainOwnedCampaignIds([campaignId])).has(campaignId)
}

/**
 * A stop is lifted on a campaign the brain owns: the default bids' memories go with it — but not one of a default bid that is
 * low now. The brain gives keyword bids back from its own log and never writes a default bid, so nothing else knows that one.
 */
async function forgetDefaultBids(where: { id: string } | { campaignId: string; bidsSuppressedAt: null }): Promise<void> {
  const groups = await prisma.adGroup.findMany({ where: { ...where, suppressedFromBidCents: { not: null } }, select: { id: true, defaultBidCents: true, suppressedFromBidCents: true } })
  for (const g of groups) {
    if (isHeldLow({ bidCents: g.defaultBidCents, suppressedFromBidCents: g.suppressedFromBidCents })) logger.warn('[no-pause] a default bid is still low on a campaign the bid brain owns — its old bid is kept', { adGroupId: g.id, bidCents: g.defaultBidCents, wantCents: g.suppressedFromBidCents })
    else await prisma.adGroup.updateMany({ where: { id: g.id, defaultBidCents: g.defaultBidCents }, data: { suppressedFromBidCents: null } })
  }
}

/**
 * ADS AUTONOMY W1-5 — the bounds a give-back (a restore after a stop, a base-bid revert) is held to, per ad group: the
 * campaign's own bid bounds, the bid policies and the ads strategy band of the ad group's products — whoever restores
 * (an engine, a rule, a person's Restore click or a Claude request he approved: a restore puts back what was, inside the
 * limits in force today, rather than waiting for a confirmation). Read once per campaign, only when there is something
 * to give back.
 */
export async function giveBackBounds(campaignId: string, adGroupIds: string[]): Promise<(adGroupId: string) => { max: BidBound | null; min: BidBound | null }> {
  const camp = await prisma.campaign.findUnique({
    where: { id: campaignId },
    select: { marketplace: true, portfolioId: true, minBidCents: true, maxBidCents: true, minBudgetCents: true, maxBudgetCents: true },
  })
  if (!camp) return () => ({ max: null, min: null })
  const base = await effectiveBidBounds({ campaignId, campaign: camp, strategy: NO_LIMITS })
  const strategy = !adGroupIds.length
    ? new Map<string, { limits: StrategyBidLimits }>()
    : await strategyBidReader().forAdGroups([...new Set(adGroupIds)].map((adGroupId) => ({ adGroupId, marketplace: camp.marketplace })))
  return (adGroupId) => withStrategyBand(base, strategy.get(adGroupId)?.limits ?? NO_LIMITS)
}

/**
 * W1-5 — the silent stop, fixed. A give-back is a forced RAISE, and the write gate refuses a raise above the highest bid
 * (or below the lowest) that binds it: the bid then stayed at the stop's 2¢ and nobody was told. It now goes back to
 * the remembered bid held inside those bounds — min(remembered, highest bid), and up to the lowest bid — and the
 * reason (and the run's `holds`) says so.
 */
function heldGiveBack(
  remembered: number, current: number, bounds: { max: BidBound | null; min: BidBound | null }, reason: string, holds: BidHoldLog | undefined,
): { cents: number; reason: string } {
  const c = clampBid(remembered, bounds, { currentCents: current, forced: true })
  if (!c.held) return { cents: remembered, reason }
  holds?.holds.push({ kind: 'restore', side: c.held.side, source: c.held.limit.source, wantedCents: remembered, writtenCents: c.cents })
  return { cents: c.cents, reason: `${reason} — put back at ${c.cents}¢, not the remembered ${remembered}¢: the ${bidSideWords(c.held.side)} (${c.held.limit.source})` }
}

/**
 * PB-5b — a playbook START's give-back of one remembered (planned) bid, decided once for its preview and its run. A bid
 * still at the floor goes back to the bid remembered, held inside the bounds that bind it (as heldGiveBack) but never
 * ABOVE it: a lowest bid that binds puts back the remembered bid, no more. A bid that left the floor since it was floored
 * (an engine or a person set it) is `left` as it stands. Pure.
 */
export function plannedGiveBack(
  remembered: number, current: number, floorCents: number, bounds: { max: BidBound | null; min: BidBound | null },
): { left: true } | { cents: number; heldBy: string | null } {
  if (current > floorCents) return { left: true }
  const c = clampBid(remembered, bounds, { currentCents: current, forced: true })
  if (!c.held || c.cents > remembered) return { cents: Math.min(c.cents, remembered), heldBy: null }
  return { cents: c.cents, heldBy: `the ${bidSideWords(c.held.side)} (${c.held.limit.source})` }
}

export const SUPPRESSION_FLOOR_CENTS = 2
// MB.1 — Amazon's own SP minimum bid is 2¢, and a floor of €100 is past any plausible
// keyword bid, so a value outside this range is a typo rather than an intention. Clamped
// (not rejected) because refusing here would leave a Min-bid window holding the PREVIOUS
// target's bids — failing open on spend is the worse of the two failures.
const FLOOR_MIN_CENTS = SUPPRESSION_FLOOR_CENTS
const FLOOR_MAX_CENTS = 10_000
/** MB.1 — the effective floor for a requested value. null/absent → the legacy 2¢. */
export function normaliseFloorCents(cents: number | null | undefined): number {
  if (cents == null || !Number.isFinite(cents)) return SUPPRESSION_FLOOR_CENTS
  return Math.max(FLOOR_MIN_CENTS, Math.min(FLOOR_MAX_CENTS, Math.round(cents)))
}

/**
 * MB.1 — where one entity's bid belongs when an already-suppressed campaign moves to a new
 * floor. Pure and exported because the whole safety of re-flooring rests on one rule that is
 * far easier to state than to re-derive while reading a database loop: a floored bid may
 * move to the new floor, but NEVER above the bid it had before suppression. Raising past
 * `remembered` would spend more inside a Min-bid window than the campaign spent when it was
 * serving normally — which no reading of "Min bid" permits.
 *
 * `remembered` null = an entity that appeared after suppression (a keyword added mid-window)
 * and therefore has no pre-suppression bid to be bounded by; it simply takes the floor.
 */
export function refloorBidCents(floorCents: number, remembered: number | null): number {
  return remembered != null ? Math.min(floorCents, remembered) : floorCents
}

/** Floor every bid in the campaign to ~2¢ (or `floorCents`), remembering each prior bid.
 * Idempotent (no-op if already suppressed). Returns how many entities were moved.
 *
 * MB.1 — `floorCents` defaults to the legacy constant, so every existing caller
 * (dayparting, retail-readiness, budget-enforce, blueprint-apply) is unchanged. The floor
 * only ever moves a bid DOWN: selection is `> floorCents`, so a bid already at or below it
 * is left alone rather than raised to meet it. */
async function stopBids(
  campaignId: string,
  // MCP full control A8 — `changeSetId` (optional) tags every write with an approved request's id; absent for every
  // existing caller, which behaves exactly as before. ADS AUTONOMY W3-1 — `evidence` (optional) goes on every write's
  // audit row (the recommendation the stop carries out); absent, nothing changes.
  // PB-5b — `manual` (optional): a person approved it (a playbook STOP he approved): his writes pass the allowlist like
  // his other edits (isPersonEdit). Absent for every existing caller.
  // P2b — `allowSbSd` (optional): suppress-campaign on a Sponsored Display campaign: its ad group default bids and target
  // bids go to SD's own endpoints (ads-mutation.service.ts adProductRefused). Absent: Sponsored Products only, as before.
  // `said`: hears why nothing was stopped (stop-truth.ts: a campaign whose bids cannot go that low gets no mark).
  opts: { actor: AdsActor; reason?: string; applyImmediately?: boolean; floorCents?: number | null; changeSetId?: string | null; evidence?: AdWriteEvidence | null; manual?: boolean; allowSbSd?: boolean; said?: { notStopped?: string } },
): Promise<number> {
  const camp = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { ...STOP_COLUMNS, ...STOP_SOURCE_SELECT } })
  if (!camp) return 0
  const no = noLowBidsWhy(camp, opts.allowSbSd)
  if (no) return notStopped({ campaignId }, no, opts)
  const floor = normaliseFloorCents(opts.floorCents)
  // BB-8 — the bid brain owns it: the stop is declared, and the brain floors the bids (see ownedByBrain). Pre-go-live —
  // asked before the "already floored" no-op: a stop declared over the brain's own floor must land (declareOwnedStop).
  if (await ownedByBrain(campaignId)) {
    await declareOwnedStop(campaignId, camp, floor, opts)
    return 0
  }
  if (isStopped(camp)) return keepSecondStop(camp, floor, opts)
  const reason = opts.reason ?? 'no-pause: bids floored instead of pausing'
  const write = { actor: opts.actor, reason, applyImmediately: opts.applyImmediately ?? true, force: true, changeSetId: opts.changeSetId ?? null, ...(opts.evidence ? { evidence: opts.evidence } : {}), ...(opts.manual ? { manual: true } : {}), ...(opts.allowSbSd ? { allowSbSd: true } : {}) }
  // The mark first, so a run cut off half-way reads as stopped, and a give-back still writing stops at its next bid;
  // compare-and-set, so of two stops at the same moment one takes the mark and the other is kept beside it.
  const marked = await prisma.campaign.updateMany({ where: { id: campaignId, bidsSuppressedAt: null }, data: markOf(floor, opts.actor) })
  if (marked.count === 0) {
    const now = await prisma.campaign.findUnique({ where: { id: campaignId }, select: STOP_COLUMNS })
    return now && isStopped(now) ? keepSecondStop(now, floor, opts) : 0
  }
  // An ad group whose own stop is being lifted joins this one: its bids go low again, and this stop gives them back.
  const liftedGroups = new Set(isLifting(camp) ? [] : (await prisma.adGroup.findMany({ where: { campaignId, bidsSuppressedAt: null, bidsGiveBackAt: { not: null } }, select: { id: true } })).map((g) => g.id))

  // A memory from a stop being lifted stays (the bid it is on its way to), and so does the one behind any bid that is held low:
  // a stop's bid is no normal bid, whatever its height (a strategy's stop may be 9¢). Any other memory is a leftover: the bid
  // in force is what this stop puts back.
  const keep = (r: BidRow) => (r.remembered != null && (isLifting(camp) || liftedGroups.has(r.adGroupId) || isHeldLow({ bidCents: r.bid, suppressedFromBidCents: r.remembered, baseBidFromCents: r.base })) ? r.remembered : r.bid)
  const above = async () => {
    // Every bid above the floor: ad-group defaults (AUTO targeting and the fallback bid), then keyword / product / category
    // targets, never a negative (it carries no spend bid). An ad group stopped on its own keeps its own floor.
    const groups = await prisma.adGroup.findMany({ where: { campaignId, defaultBidCents: { gt: floor }, OR: [{ suppressedFromBidCents: null }, { bidsSuppressedAt: null }] }, select: { id: true, defaultBidCents: true, suppressedFromBidCents: true, baseBidFromCents: true } })
    const targets = await prisma.adTarget.findMany({ where: { adGroup: { campaignId }, isNegative: false, bidCents: { gt: floor }, OR: [{ suppressedFromBidCents: null }, { adGroup: { bidsSuppressedAt: null } }] }, select: { id: true, adGroupId: true, bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true } })
    return bidRows(groups, targets)
  }
  const due = await above()
  const { moved, refused } = await lowerBids(due, () => floor, keep, write, { what: 'suppress' })
  // A give-back that had looked at the mark just before this stop set it may have raised one more bid since: a second look.
  // Its memory is the one this stop saved. (Not the bids that were just refused.)
  const again = isLifting(camp) || liftedGroups.size ? (await above()).filter((r) => !refused.has(r.id)) : []
  const more = again.length ? (await lowerBids(again, () => floor, (r) => r.remembered ?? r.bid, write, { what: 'suppress, raised meanwhile' })).moved : 0
  if (liftedGroups.size) await prisma.adGroup.updateMany({ where: { id: { in: [...liftedGroups] }, bidsSuppressedAt: null }, data: { bidsGiveBackAt: null, bidsGiveBackBy: null } })
  logger.info('[no-pause] suppressed campaign bids', { campaignId, floor, bids: due.length, touched: moved + more, ...(isLifting(camp) ? { overLiftBy: camp.bidsGiveBackBy } : {}) })
  return moved + more
}

/**
 * A stop of the whole campaign: every bid low (stopBids), and then every percent of a place to 0, or 2 cents could still cost 20 at the top of the search
 * (stop-places.ts). An hour of an hourly plan changes no percent here. Returns how many bids moved.
 */
export async function suppressCampaignBids(campaignId: string, opts: Parameters<typeof stopBids>[1]): Promise<number> {
  const moved = await stopBids(campaignId, opts)
  await placesFollow(campaignId, { actor: opts.actor, changeSetId: opts.changeSetId, manual: opts.manual })
  return moved
}
/** The end of a stop: the bids come back (giveBidsBack), and then the percents of the places, unless another stop still holds them. Returns how many bids came back. */
export async function restoreCampaignBids(campaignId: string, opts: Parameters<typeof giveBidsBack>[1]): Promise<number> {
  const back = await giveBidsBack(campaignId, opts)
  if (!opts.dryRun) await placesFollow(campaignId, { actor: opts.actor, reason: opts.reason, changeSetId: opts.changeSetId, manual: opts.manual })
  return back
}

/** No bid can go low there: nothing is marked and nothing is sent. The writer of the stop hears why. */
function notStopped(at: { campaignId: string } | { adGroupId: string }, why: string, opts: { actor: AdsActor; said?: { notStopped?: string } }): 0 {
  if (opts.said) opts.said.notStopped = why
  logger.info('[no-pause] not stopped: its bids cannot go low', { ...at, by: opts.actor, why })
  return 0
}

const STOP_COLUMNS = { id: true, bidsSuppressedAt: true, bidsSuppressedBy: true, bidsSuppressedFloorCents: true, bidsGiveBackAt: true, bidsGiveBackBy: true } as const

/** Ad groups and targets as one list of bids, ad groups first. */
function bidRows(
  groups: ReadonlyArray<{ id: string; defaultBidCents: number; suppressedFromBidCents: number | null; baseBidFromCents?: number | null }>,
  targets: ReadonlyArray<{ id: string; adGroupId: string; bidCents: number; suppressedFromBidCents: number | null; baseBidFromCents?: number | null }>,
): BidRow[] {
  return [
    ...groups.map((g): BidRow => ({ entity: 'AD_GROUP', id: g.id, adGroupId: g.id, bid: g.defaultBidCents, remembered: g.suppressedFromBidCents ?? null, base: g.baseBidFromCents })),
    ...targets.map((t): BidRow => ({ entity: 'AD_TARGET', id: t.id, adGroupId: t.adGroupId, bid: t.bidCents, remembered: t.suppressedFromBidCents ?? null, base: t.baseBidFromCents })),
  ]
}

/**
 * A stop on a campaign another owner has stopped already: the bids are low, so nothing needs to move — but the second stop
 * is kept (a STOP hold), or the first owner's give-back would lift it unasked: a person's stop at night was gone in the
 * morning, and the budget and stock stops came minutes after every bid had come back. It takes the mark when the first is
 * lifted (handMarkToStopHold), and its owner's lift ends it. The same owner's second stop only finishes the first (finishStop).
 * A lower stop bid is applied now. Returns how many bids moved.
 */
async function keepSecondStop(camp: { id: string; bidsSuppressedBy: string | null; bidsSuppressedFloorCents: number | null }, floor: number, opts: Parameters<typeof suppressCampaignBids>[1]): Promise<number> {
  if (sameStopOwner(camp.bidsSuppressedBy, opts.actor)) return finishStop(camp.id, opts)
  await declareStopHold(camp.id, floor, opts)
  const still = await prisma.campaign.findUnique({ where: { id: camp.id }, select: STOP_COLUMNS })
  if (still && !isStopped(still)) {
    // The first stop was lifted at this very moment, before it could see this one: this stop takes the campaign itself.
    await endStopHolds(camp.id, { actor: opts.actor })
    return stopBids(camp.id, opts)
  }
  logger.info('[no-pause] a second stop kept beside the one in force', { campaignId: camp.id, floor, by: opts.actor, heldBy: camp.bidsSuppressedBy })
  if (floor >= normaliseFloorCents(camp.bidsSuppressedFloorCents)) return 0
  return refloorCampaignBids(camp.id, { actor: opts.actor, floorCents: camp.bidsSuppressedFloorCents, reason: opts.reason, applyImmediately: opts.applyImmediately, changeSetId: opts.changeSetId, manual: opts.manual, onlyLower: true })
}

/**
 * Of these campaigns: those a stop holds that still have a bid above it — a low bid the database could not save or Amazon
 * did not take, a run cut off half-way, a keyword added since. An engine that sees its own stop in force asks this once per
 * run and finishes those (finishStop): the mark alone never proved that every bid is low. Sponsored Products only, as the
 * engines' stops, and with `allowSbSd` Display that pays for clicks (the month limit). Read only.
 */
export async function stopsLeftOpen(campaignIds: readonly string[], allowSbSd = false): Promise<Set<string>> {
  const out = new Set<string>()
  if (!campaignIds.length) return out
  const stopped = await prisma.campaign.findMany({ where: { id: { in: [...new Set(campaignIds)] }, bidsSuppressedAt: { not: null } }, select: { id: true, bidsSuppressedFloorCents: true, ...STOP_SOURCE_SELECT } })
  const byFloor = new Map<number, string[]>()
  for (const c of stopped) if (!isSbSdCampaign(c) || (allowSbSd && !noLowBidsWhy(c, true))) byFloor.set(normaliseFloorCents(c.bidsSuppressedFloorCents), [...(byFloor.get(normaliseFloorCents(c.bidsSuppressedFloorCents)) ?? []), c.id])
  for (const [floor, ids] of byFloor) {
    for (const g of await prisma.adGroup.findMany({ where: { campaignId: { in: ids }, bidsSuppressedAt: null, defaultBidCents: { gt: floor }, ...STILL_THERE }, select: { campaignId: true }, distinct: ['campaignId'] })) out.add(g.campaignId)
    for (const t of await prisma.adTarget.findMany({ where: { adGroup: { campaignId: { in: ids.filter((id) => !out.has(id)) }, bidsSuppressedAt: null }, isNegative: false, bidCents: { gt: floor }, ...STILL_THERE }, select: { adGroup: { select: { campaignId: true } } } })) out.add(t.adGroup.campaignId)
  }
  return out
}

/**
 * The owner of a stop finishes it: what is still above its bid comes down (stopsLeftOpen), as its first call would have
 * lowered it. Nothing else moves, a bid refused a moment ago waits (refloorCampaignBids `onlyLower`), and another owner's
 * stop is left to its owner. Returns the bids lowered.
 */
export async function finishStop(campaignId: string, opts: { actor: AdsActor; reason?: string; applyImmediately?: boolean; changeSetId?: string | null; manual?: boolean; allowSbSd?: boolean }): Promise<number> {
  const camp = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { ...STOP_COLUMNS, type: true, adProduct: true } })
  if (!camp || !isStopped(camp) || !sameStopOwner(camp.bidsSuppressedBy, opts.actor) || (isSbSdCampaign(camp) && !opts.allowSbSd)) return 0
  return refloorCampaignBids(campaignId, { actor: opts.actor, reason: opts.reason, applyImmediately: opts.applyImmediately, changeSetId: opts.changeSetId, manual: opts.manual, allowSbSd: opts.allowSbSd, floorCents: camp.bidsSuppressedFloorCents, onlyLower: true })
}

/** stopsLeftOpen for ad groups stopped on their own; their owner finishes them with finishAdGroupStop. */
export async function adGroupStopsLeftOpen(adGroupIds: readonly string[]): Promise<Set<string>> {
  if (!adGroupIds.length) return new Set()
  const groups = await prisma.adGroup.findMany({ where: { id: { in: [...adGroupIds] }, bidsSuppressedAt: { not: null }, ...STILL_THERE }, select: { id: true, defaultBidCents: true, bidsSuppressedFloorCents: true, targets: { where: { isNegative: false, ...STILL_THERE }, orderBy: { bidCents: 'desc' }, take: 1, select: { bidCents: true } } } })
  return new Set(groups.filter((g) => Math.max(g.defaultBidCents, g.targets[0]?.bidCents ?? 0) > normaliseFloorCents(g.bidsSuppressedFloorCents)).map((g) => g.id))
}

/**
 * MB.1 — move an ALREADY-suppressed campaign to a different floor.
 *
 * Two Min-bid windows can want different floors back-to-back (paint "Min bid" 02–06 and a
 * 5¢ variant 06–09). suppressCampaignBids is deliberately idempotent — it returns 0 the
 * moment `bidsSuppressedAt` is set — so without this the second window would silently keep
 * the first window's floor for as long as the campaign stayed suppressed.
 *
 * Two invariants make this safe to run every tick:
 *  · `suppressedFromBidCents` is NEVER written here. It is the campaign's only memory of
 *    what to restore to, and re-flooring must not be able to overwrite it with a floor.
 *  · A bid never goes ABOVE its remembered original: the target is min(floor, remembered).
 *    Raising the floor above the pre-suppression bid would spend more than the operator was
 *    spending before Min bid was ever painted, which no reading of "Min bid" permits.
 *
 * Entities that appeared since suppression (a keyword added mid-window) have no memory yet,
 * so they are remembered and floored here too — otherwise they would keep serving at full
 * bid inside a Min-bid window. Returns how many entities moved.
 */
export async function refloorCampaignBids(
  campaignId: string,
  // PB-5b — `changeSetId` and `manual` (optional) as in suppressCampaignBids: a playbook STOP that floors again what a
  // START left half done. Absent for every existing caller.
  // `onlyLower` (the low-bid watch, a second stop): bids above the stop's come down, none goes up to it; and a bid that was
  // refused a moment ago waits.
  opts: { actor: AdsActor; reason?: string; applyImmediately?: boolean; floorCents?: number | null; changeSetId?: string | null; manual?: boolean; onlyLower?: boolean; allowSbSd?: boolean; out?: GiveBackOut; /** Count, write nothing. */ dryRun?: boolean; /** At most this many bids now (`out.later`: the rest). */ limit?: number },
): Promise<number> {
  const camp = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { ...STOP_COLUMNS, marketplace: true, type: true, adProduct: true } })
  if (!camp || !isStopped(camp)) return 0 // not suppressed → suppressCampaignBids owns this
  const floor = normaliseFloorCents(opts.floorCents)
  // BB-8 — the bid brain owns it: only the declared floor moves; the brain sets the bids.
  if (await ownedByBrain(campaignId)) {
    if (camp.bidsSuppressedFloorCents !== floor) await prisma.campaign.update({ where: { id: campaignId }, data: { bidsSuppressedFloorCents: floor } })
    return 0
  }
  const current = camp.bidsSuppressedFloorCents ?? SUPPRESSION_FLOOR_CENTS // null = pre-MB.1 row, floored at 2¢
  const reason = opts.reason ?? `no-pause: floor moved ${(current / 100).toFixed(2)} → ${(floor / 100).toFixed(2)}`
  // A second stop kept beside the mark may ask for a lower bid: the lowest wins.
  const low = await lowestStopFloor(campaignId, floor)

  // W1-6b — an ad group floored on its own keeps its own floor: its owner moves it, never this campaign floor.
  const groups = await prisma.adGroup.findMany({
    where: { campaignId, bidsSuppressedAt: null, OR: [{ suppressedFromBidCents: { not: null } }, { defaultBidCents: { gt: low } }], ...(opts.onlyLower ? STILL_THERE : {}) },
    select: { id: true, defaultBidCents: true, suppressedFromBidCents: true },
  })
  const targets = await prisma.adTarget.findMany({
    where: { adGroup: { campaignId, bidsSuppressedAt: null }, isNegative: false, OR: [{ suppressedFromBidCents: { not: null } }, { bidCents: { gt: low } }], ...(opts.onlyLower ? STILL_THERE : {}) },
    select: { id: true, adGroupId: true, bidCents: true, suppressedFromBidCents: true },
  })
  const want = (r: BidRow) => refloorBidCents(low, r.remembered)
  const all = bidRows(groups, targets).filter((r) => (opts.onlyLower ? r.bid > want(r) : r.bid !== want(r)))
  const no = opts.onlyLower && all.length ? await gateRefusals(all.map((r) => ({ ...r, cents: want(r) })), camp, { ...opts, lowers: true }) : { rows: new Map<string, string>() }
  if (no.all || no.rows.size) {
    if (opts.out) Object.assign(opts.out, { failed: no.all ? all.length : no.rows.size, waiting: 0, refused: no.all ?? [...no.rows.values()][0] })
    logger.info('[no-pause] bids above the stop cannot be lowered now — asked again later', { campaignId, bids: no.all ? all.length : no.rows.size, why: no.all ?? [...no.rows.values()][0] })
  }
  if (no.all) return 0
  let due = all.filter((r) => !no.rows.has(r.id))
  if (opts.dryRun || opts.limit != null) {
    const writes = opts.onlyLower ? await writesOf(due) : null
    due = due.filter((r) => !writes || !waitBeforeRetry(want(r), writes(r)))
    if (opts.dryRun) return due.length
    if (due.length > opts.limit!) { if (opts.out) opts.out.later = due.length - opts.limit!; due = due.slice(0, opts.limit) }
  }
  // Remember first, and only for a bid with no memory yet — an existing memory is the pre-suppression bid and must
  // survive every re-floor.
  const { moved } = await lowerBids(due, want, (r) => r.remembered ?? r.bid, {
    actor: opts.actor, reason, applyImmediately: opts.applyImmediately ?? true, force: true, ...(opts.changeSetId ? { changeSetId: opts.changeSetId } : {}), ...(opts.manual ? { manual: true } : {}), ...(opts.allowSbSd ? { allowSbSd: true } : {}),
  }, { what: 'refloor', retry: opts.onlyLower })

  // Stamped even when nothing moved: every bid already sitting at or under the new floor is
  // a legitimate outcome, and recording it stops the next tick re-running the same scan.
  if (current !== floor) await prisma.campaign.update({ where: { id: campaignId }, data: { bidsSuppressedFloorCents: floor } })
  if (moved) logger.info('[no-pause] re-floored campaign bids', { campaignId, from: current, to: low, touched: moved })
  return moved
}

/**
 * W1-5 — the bid each remembered target goes back to on a restore, read only and decided as restoreCampaignBids decides
 * it (giveBackBounds + the same clamp): the restore-campaign preview shows these, so what is approved is what lands.
 * `heldBy` names the limit when it is not the remembered bid.
 */
export async function restoreBidsFor(
  campaignId: string,
  targets: ReadonlyArray<{ id: string; adGroupId: string; bidCents: number; suppressedFromBidCents: number }>,
): Promise<Map<string, { cents: number; heldBy: string | null }>> {
  if (!targets.length) return new Map()
  const boundsOf = await giveBackBounds(campaignId, targets.map((t) => t.adGroupId))
  return new Map(targets.map((t) => {
    const c = clampBid(t.suppressedFromBidCents, boundsOf(t.adGroupId), { currentCents: t.bidCents, forced: true })
    return [t.id, { cents: c.cents, heldBy: c.held ? `the ${bidSideWords(c.held.side)} (${c.held.limit.source})` : null }]
  }))
}

/** Restore every remembered bid and clear the suppression flag. Idempotent (no-op if
 * not suppressed). Returns how many entities were restored.
 * 1e (CM-9) — "remembered" includes a bid a person set while the floor held: his edit replaces the
 * memory (ads-mutation.service.ts, keepPersonBidThroughRestore), so this puts back HIS bid. */
async function giveBidsBack(
  campaignId: string,
  // MCP full control A8 — `changeSetId` as in suppressCampaignBids: optional, additive.
  // 1e — `manual`: a person clicked Restore (the Budget Manager control plane): it passes the halt and autonomy OFF
  // like his other edits (isPersonEdit). Engines never set it, so their restores still wait for Resume (S1).
  // W1-5 — `holds`: a run's collector for the restores a bound held below (or above) the remembered bid (its run line).
  // PB-5b — `planned` (a playbook START): each bid goes back as plannedGiveBack decides — never above the bid remembered,
  // and one that left the floor since (`floorCents`: the floor the campaign was put at) stays as it is, its memory
  // dropped, and is listed in `left`. Absent for every existing caller.
  opts: {
    actor: AdsActor; reason?: string; applyImmediately?: boolean; changeSetId?: string | null; manual?: boolean; holds?: BidHoldLog
    planned?: { floorCents: number; left: Array<{ kind: 'adGroup' | 'target'; id: string; bidCents: number; rememberedCents: number }> }
    /** P2b — restore-campaign on a Sponsored Display campaign: its bids go back on SD's own endpoints (as suppressCampaignBids). */
    allowSbSd?: boolean
    /** What is left after this call: the caller's to report (GiveBackOut). */
    out?: GiveBackOut
    /** The low-bid watch: never above the bid remembered, even where today's lowest bid is higher (a person decides that). */
    neverAbove?: boolean
    /** The low-bid watch: ask the write gate before the first write too, and leave the stop as it is when it says no. */
    askFirst?: boolean
    /** The low-bid watch: count the bids it would write, and change nothing. */
    dryRun?: boolean
    /** The low-bid watch: at most this many bids now; the rest waits for the next call (`out.later`). */
    limit?: number
  },
): Promise<number> {
  const camp = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { ...STOP_COLUMNS, marketplace: true, type: true, adProduct: true, suppressedFromPlacements: true, suppressedFromBiddingStrategy: true } })
  if (!camp) return 0
  // ONE BRAIN AB-2 — the rollback: on a campaign the brain no longer runs (the server switch off, op shadow, a product that
  // left the brain), what its stop recipe saved — the lanes it set to 0 %, the strategy it switched to down only — goes back
  // with the bids, as the one who lifts the stop, and the memory is cleared (a refused write keeps it for the next restore).
  // A campaign that never had the recipe holds no memory: nothing changes for it.
  const stopMemory = camp.suppressedFromPlacements != null || camp.suppressedFromBiddingStrategy != null
  const giveBackRecipe = async () => {
    const { giveBackStopMemory } = await import('./bid-brain/stop-memory.js')
    await giveBackStopMemory(campaignId, { actor: opts.actor, reason: opts.reason ?? 'no-pause: restored prior bids on resume', changeSetId: opts.changeSetId ?? null, manual: opts.manual, lanes: 'keep' }) // the places follow the bids (restoreCampaignBids)
      .catch((e) => logger.warn('[no-pause] could not give back the stop recipe\'s saved settings — the next restore tries again', { campaignId, error: (e as Error).message }))
  }
  // BB-8 — the bid brain owns it: the stop is lifted by clearing its marks; the brain gives the bids back. A memory left
  // from before the campaign joined the brain is dropped (an ad group floored on its own keeps its floor and memory).
  // Pre-go-live — an owner lifts its own stop only: its STOP hold ends (declareOwnedStop), and the mark clears when it is
  // this owner's (a person's restore lifts every stop); another owner's stop keeps the mark and the floor. #513 review — a
  // stop still declared as a STOP hold takes the mark this owner frees (handMarkToStopHold), with the saved bids.
  if (await ownedByBrain(campaignId)) {
    await endStopHolds(campaignId, opts)
    if (!camp.bidsSuppressedAt && !isLifting(camp)) return 0
    // (A stop lifted before the campaign joined the brain, still waiting for Amazon, has no owner any more: the brain takes over.)
    const mine = opts.manual === true || !camp.bidsSuppressedBy || camp.bidsSuppressedBy === opts.actor
    if (!mine) {
      logger.info('[no-pause] another owner\'s stop still holds this campaign the bid brain owns — left as it is', { campaignId, by: opts.actor, held: camp.bidsSuppressedBy })
      return 0
    }
    if (!opts.manual && camp.bidsSuppressedAt && await handMarkToStopHold(campaignId, opts.actor)) return 0
    // Memories first, the marks last: a run cut off half-way still reads as stopped, and the next give-back finishes it.
    await forgetDefaultBids({ campaignId, bidsSuppressedAt: null })
    await prisma.adTarget.updateMany({ where: { adGroup: { campaignId, bidsSuppressedAt: null }, suppressedFromBidCents: { not: null } }, data: { suppressedFromBidCents: null } })
    await prisma.campaign.update({ where: { id: campaignId }, data: NO_MARK })
    logger.info('[no-pause] stop lifted on a campaign the bid brain owns — the brain gives its bids back', { campaignId, by: opts.actor })
    return 0
  }
  let again = isLifting(camp) // lifted before: only what Amazon does not hold yet is asked again
  if (!camp.bidsSuppressedAt && !again) { // not suppressed → no-op for the bids (AB-2: a recipe's memory still goes back)
    if (stopMemory && !opts.dryRun) await giveBackRecipe()
    return 0
  }
  // #513 review — a campaign that left the brain with a stop still declared as a STOP hold (enrollment.ts keeps it): the
  // lift ends this owner's own (a person's: every one), and another still declared takes the mark — the bids stay floored
  // with their memory, for that owner's lift. A campaign never owned has none: one update and one read, nothing changes.
  const ended = opts.dryRun ? 0 : await endStopHolds(campaignId, opts)
  // This owner's stop was only kept beside another owner's (keepSecondStop): that is what ends. The other stop, its mark and
  // its low bids stay for its own owner.
  if (ended && !opts.manual && isStopped(camp) && camp.bidsSuppressedBy && !sameStopOwner(camp.bidsSuppressedBy, opts.actor)) {
    logger.info('[no-pause] a second stop lifted — the first still holds the campaign', { campaignId, by: opts.actor, heldBy: camp.bidsSuppressedBy })
    return 0
  }
  if (!opts.manual && !again && !opts.dryRun && await handMarkToStopHold(campaignId, opts.actor)) return 0
  const reason = opts.reason ?? 'no-pause: restored prior bids on resume'

  // Every remembered bid goes back; nothing of it is forgotten here (giveBackRows). The mark goes, and the campaign says that
  // its bids are on their way (liftedBy): each that lands clears its memory, and the last one that sign (low-bid-memory.ts
  // settleLowBidWrite); a bid that does not land leaves both, and the next call asks it again. Asked again, or by the watch,
  // a bid archived or gone from Amazon is left out.
  // W1-6b — an ad group floored on its own (a product over its own cap) stays floored: only its owner lifts it.
  const there = again || opts.askFirst ? STILL_THERE : {}
  const groups = await prisma.adGroup.findMany({ where: { campaignId, bidsSuppressedAt: null, suppressedFromBidCents: { not: null }, ...there }, select: { id: true, suppressedFromBidCents: true, defaultBidCents: true } })
  const targets = await prisma.adTarget.findMany({ where: { adGroup: { campaignId, bidsSuppressedAt: null }, suppressedFromBidCents: { not: null }, ...there }, select: { id: true, suppressedFromBidCents: true, bidCents: true, adGroupId: true } })
  const rows = bidRows(groups, targets)
  // W1-5 — held inside the bounds that bind this write (heldGiveBack): never refused into a silent stop.
  const boundsOf = rows.length ? await giveBackBounds(campaignId, rows.map((r) => r.adGroupId)) : null
  // PB-5b — a START's give-back (plannedGiveBack); null: the bid left the floor since, and stays as it is.
  const backOf = (r: BidRow, holds = opts.holds) => {
    const bounds = boundsOf!(r.adGroupId)
    if (!opts.planned) return notAbove(r, heldGiveBack(r.remembered as number, r.bid, bounds, reason, holds), reason, opts.neverAbove)
    const p = plannedGiveBack(r.remembered as number, r.bid, opts.planned.floorCents, bounds)
    if ('left' in p) return null
    return { cents: p.cents, reason: p.heldBy ? `${reason} — put back at ${p.cents}¢, not the planned ${r.remembered}¢: ${p.heldBy}` : reason }
  }
  const no = again || opts.askFirst
    ? await gateRefusals(rows.flatMap((r) => { const b = backOf(r, undefined); return b && !b.blocked && b.cents !== r.bid ? [{ ...r, cents: b.cents }] : [] }), camp, opts)
    : { rows: new Map<string, string>() }
  const refused = no.all ?? [...no.rows.values()][0]
  if (no.all) {
    if (opts.out) Object.assign(opts.out, { failed: rows.length, waiting: 0, refused })
    logger.info('[no-pause] the bids still cannot come back — kept, asked again later', { campaignId, bids: rows.length, since: camp.bidsGiveBackAt, why: refused })
    return 0
  }
  const how = {
    what: 'restore', dryRun: opts.dryRun, limit: opts.limit,
    left: (r: BidRow) => opts.planned!.left.push({ kind: r.entity === 'AD_GROUP' ? 'adGroup' : 'target', id: r.id, bidCents: r.bid, rememberedCents: r.remembered as number }),
  }
  const write = { actor: opts.actor, applyImmediately: opts.applyImmediately ?? true, force: true, changeSetId: opts.changeSetId ?? null, manual: opts.manual, ...(opts.allowSbSd ? { allowSbSd: true } : {}) }
  const askable = rows.filter((r) => !no.rows.has(r.id))
  if (opts.dryRun) {
    const { written, failed, waiting } = await giveBackRows(askable, (r) => backOf(r, undefined), write, how)
    if (opts.out) Object.assign(opts.out, { failed: failed + no.rows.size, waiting, ...(refused ? { refused } : {}) })
    return written
  }
  const at = new Date()
  if (!again) {
    // Compare-and-set on the stop it read: one that came since is not this caller's to lift.
    const lifted = await prisma.campaign.updateMany({ where: { id: campaignId, bidsSuppressedAt: camp.bidsSuppressedAt }, data: liftedBy(opts.actor, at) })
    if (!lifted.count) {
      const now = await prisma.campaign.findUnique({ where: { id: campaignId }, select: STOP_COLUMNS })
      if (!now || !isLifting(now)) return 0
      again = true // another give-back lifted it a moment ago
    } else if (await handMarkToStopHold(campaignId, opts.actor)) return 0 // a second stop came while this one was read
  }

  const back = await giveBackRows(askable, backOf, write, how)
  const { touched, waiting } = back
  const failed = back.failed + no.rows.size
  if (opts.out) Object.assign(opts.out, { failed, waiting, ...(refused ? { refused } : {}), ...(back.later ? { later: back.later } : {}), ...(back.stopped ? { stopped: true } : {}) })
  if (back.stopped) {
    logger.info('[no-pause] a stop came back while the bids were on their way — the rest stays low', { campaignId, touched })
    return touched
  }

  if (!again && failed > 0 && touched === 0 && waiting === 0) {
    // Not one bid was accepted: nothing was lifted. The stop stands as it was, and its owner asks again.
    await prisma.campaign.updateMany({ where: { id: campaignId, bidsSuppressedAt: null, bidsGiveBackAt: at }, data: { bidsSuppressedAt: camp.bidsSuppressedAt, bidsSuppressedFloorCents: camp.bidsSuppressedFloorCents, bidsSuppressedBy: camp.bidsSuppressedBy, bidsGiveBackAt: null, bidsGiveBackBy: null } })
  }
  // Closed when nothing is left that is remembered: the worker may have landed them all while this loop still ran; and a bid
  // that a stop lowered at the very moment it was lifted keeps the lift open, and is asked for with the rest.
  else await closeGiveBack({ campaignId })
  if (failed) logger.warn('[no-pause] restore incomplete — the bids not taken stay remembered and are asked again', { campaignId, failed, touched })
  if (failed === 0 && stopMemory) await giveBackRecipe()
  logger.info('[no-pause] restored campaign bids', { campaignId, groups: groups.length, targets: targets.length, touched, failed, waiting })
  return touched
}

/**
 * ADS AUTONOMY W1-6b — floor ONE ad group on its own (a product of it over its own monthly cap): its default bid and
 * every target bid above the floor go to `floorCents` (else 2¢), each prior bid remembered, exactly as a campaign floor
 * does; the ad group carries its own owner (`bidsSuppressedBy`). Inside a campaign already floored, the bids are
 * already floored and remembered: only what is not (a keyword added since) moves, and the ownership is stamped, so the
 * campaign's restore leaves this ad group floored. Idempotent (no-op if already floored on its own). Returns how many
 * entities moved.
 */
export async function suppressAdGroupBids(
  adGroupId: string,
  opts: { actor: AdsActor; reason?: string; applyImmediately?: boolean; floorCents?: number | null; said?: { notStopped?: string } },
): Promise<number> {
  const group = await prisma.adGroup.findUnique({ where: { id: adGroupId }, select: { id: true, campaignId: true, defaultBidCents: true, suppressedFromBidCents: true, bidsSuppressedAt: true, bidsGiveBackAt: true, campaign: { select: { bidsSuppressedAt: true, bidsGiveBackAt: true, ...STOP_SOURCE_SELECT } } } })
  if (!group || isStopped(group)) return 0
  const no = noLowBidsWhy(group.campaign)
  if (no) return notStopped({ adGroupId }, no, opts)
  const floor = normaliseFloorCents(opts.floorCents)
  // BB-8 — the bid brain owns its campaign: the ad group's stop is declared, and the brain floors its bids.
  if (await ownedByBrain(group.campaignId)) {
    await prisma.adGroup.update({ where: { id: group.id }, data: markOf(floor, opts.actor) })
    logger.info('[no-pause] ad group stop declared in a campaign the bid brain owns — the brain floors its bids', { adGroupId, floor, by: opts.actor })
    return 0
  }
  // The mark first, as a campaign's stop (suppressCampaignBids).
  await prisma.adGroup.update({ where: { id: group.id }, data: markOf(floor, opts.actor) })
  // Bids on their way back from a stop lifted a moment ago (its own, or its campaign's) still carry their memory.
  const lifting = isLifting(group) || (!!group.campaign && isLifting(group.campaign))
  const targets = await prisma.adTarget.findMany({
    where: { adGroupId, isNegative: false, bidCents: { gt: floor }, ...(lifting ? {} : { suppressedFromBidCents: null }) },
    select: { id: true, adGroupId: true, bidCents: true, suppressedFromBidCents: true },
  })
  const own = group.defaultBidCents > floor && (lifting || group.suppressedFromBidCents == null) ? [group] : []
  const write = { actor: opts.actor, reason: opts.reason ?? 'no-pause: ad group bids floored instead of pausing', applyImmediately: opts.applyImmediately ?? true, force: true }
  const first = await lowerBids(bidRows(own, targets), () => floor, (r) => r.remembered ?? r.bid, write, { what: 'suppress ad group' })
  // A give-back that had looked at the marks just before may have raised one more bid since: a second look (suppressCampaignBids).
  const again = lifting ? bidRows(
    await prisma.adGroup.findMany({ where: { id: group.id, defaultBidCents: { gt: floor } }, select: { id: true, defaultBidCents: true, suppressedFromBidCents: true } }),
    await prisma.adTarget.findMany({ where: { adGroupId, isNegative: false, bidCents: { gt: floor } }, select: { id: true, adGroupId: true, bidCents: true, suppressedFromBidCents: true } }),
  ).filter((r) => !first.refused.has(r.id)) : []
  const touched = first.moved + (again.length ? (await lowerBids(again, () => floor, (r) => r.remembered ?? r.bid, write, { what: 'suppress ad group, raised meanwhile' })).moved : 0)
  logger.info('[no-pause] suppressed ad group bids', { adGroupId, floor, targets: targets.length, touched })
  return touched
}

/**
 * ADS AUTONOMY W1-6b — lift an ad group's OWN floor (its owner calls this; a campaign restore never does). Retry-safe
 * like restoreCampaignBids: the ownership goes at once, a memory only once Amazon holds its bid. Inside a campaign floored by anyone, nothing is written: the ownership is handed over to that campaign floor,
 * the memory kept, so whoever lifts the campaign floor puts these bids back too — this owner never lifts another's
 * floor. Returns how many entities were restored.
 */
export async function restoreAdGroupBids(
  adGroupId: string,
  // W1-5 — `holds` as in restoreCampaignBids. ADS AUTONOMY W3-3 — `changeSetId` and `manual` as in restoreCampaignBids
  // (an approved Claude request: its change set, and a person's approval as his own click); optional, additive.
  // `out` as in restoreCampaignBids.
  // `neverAbove` as in restoreCampaignBids.
  opts: { actor: AdsActor; reason?: string; applyImmediately?: boolean; holds?: BidHoldLog; changeSetId?: string | null; manual?: boolean; out?: GiveBackOut; neverAbove?: boolean; dryRun?: boolean; limit?: number },
): Promise<number> {
  const group = await prisma.adGroup.findUnique({ where: { id: adGroupId }, select: { id: true, campaignId: true, defaultBidCents: true, suppressedFromBidCents: true, bidsSuppressedAt: true, bidsSuppressedBy: true, bidsSuppressedFloorCents: true, bidsGiveBackAt: true, campaign: { select: { id: true, marketplace: true, type: true, adProduct: true, bidsSuppressedAt: true, bidsGiveBackAt: true } } } })
  if (!group || (!isStopped(group) && !isLifting(group))) return 0
  const handOver = () => prisma.adGroup.update({ where: { id: group.id }, data: NO_MARK })
  // BB-8 — the bid brain owns its campaign: the ad group's stop is lifted by clearing its marks and any memory; the brain
  // gives the bids back (inside a campaign stop, that stop still holds them: the brain reads it).
  if (await ownedByBrain(group.campaignId)) {
    await prisma.adTarget.updateMany({ where: { adGroupId, suppressedFromBidCents: { not: null } }, data: { suppressedFromBidCents: null } })
    await forgetDefaultBids({ id: group.id })
    await prisma.adGroup.update({ where: { id: group.id }, data: NO_MARK })
    logger.info('[no-pause] ad group stop lifted in a campaign the bid brain owns — the brain gives its bids back', { adGroupId, by: opts.actor })
    return 0
  }
  if (group.campaign && isStopped(group.campaign)) {
    await handOver()
    logger.info('[no-pause] ad group floor handed over to its campaign floor — the campaign restore puts its bids back', { adGroupId })
    return 0
  }
  const reason = opts.reason ?? 'no-pause: restored the ad group\'s prior bids'
  let again = isLifting(group)
  const targets = await prisma.adTarget.findMany({ where: { adGroupId, suppressedFromBidCents: { not: null }, ...(again ? STILL_THERE : {}) }, select: { id: true, adGroupId: true, suppressedFromBidCents: true, bidCents: true } })
  const rows = bidRows(group.suppressedFromBidCents != null ? [group] : [], targets)
  // W1-5 — held inside the bounds that bind this write (heldGiveBack), as a campaign restore: never a silent stop.
  const bounds = (await giveBackBounds(group.campaignId, [group.id]))(group.id)
  const backOf = (r: BidRow, holds = opts.holds) => notAbove(r, heldGiveBack(r.remembered as number, r.bid, bounds, reason, holds), reason, opts.neverAbove)
  // Lifted and forgotten late, as a campaign's stop (restoreCampaignBids).
  const no = again
    ? await gateRefusals(rows.flatMap((r) => { const b = backOf(r, undefined); return !('blocked' in b && b.blocked) && b.cents !== r.bid ? [{ ...r, cents: b.cents }] : [] }), group.campaign ?? { id: group.campaignId, marketplace: null }, opts)
    : { rows: new Map<string, string>() }
  const refused = no.all ?? [...no.rows.values()][0]
  if (no.all) {
    if (opts.out) Object.assign(opts.out, { failed: rows.length, waiting: 0, refused })
    logger.info('[no-pause] the ad group\'s bids still cannot come back — kept, asked again later', { adGroupId, bids: rows.length, since: group.bidsGiveBackAt, why: refused })
    return 0
  }
  const askable = rows.filter((r) => !no.rows.has(r.id))
  const write = { actor: opts.actor, applyImmediately: opts.applyImmediately ?? true, force: true, changeSetId: opts.changeSetId ?? null, manual: opts.manual }
  const how = { what: 'ad group restore', dryRun: opts.dryRun, limit: opts.limit }
  if (opts.dryRun) {
    const dry = await giveBackRows(askable, (r) => backOf(r, undefined), write, how)
    if (opts.out) Object.assign(opts.out, { failed: dry.failed + no.rows.size, waiting: dry.waiting, ...(refused ? { refused } : {}) })
    return dry.written
  }
  const at = new Date()
  if (!again) {
    const lifted = await prisma.adGroup.updateMany({ where: { id: group.id, bidsSuppressedAt: group.bidsSuppressedAt }, data: liftedBy(opts.actor, at) })
    if (!lifted.count) {
      const now = await prisma.adGroup.findUnique({ where: { id: group.id }, select: { bidsSuppressedAt: true, bidsGiveBackAt: true } })
      if (!now || !isLifting(now)) return 0
      again = true
    }
  }
  const back = await giveBackRows(askable, backOf, write, how)
  const { touched, waiting } = back
  const failed = back.failed + no.rows.size
  if (opts.out) Object.assign(opts.out, { failed, waiting, ...(refused ? { refused } : {}), ...(back.later ? { later: back.later } : {}), ...(back.stopped ? { stopped: true } : {}) })
  if (back.stopped) return touched
  if (!again && failed > 0 && touched === 0 && waiting === 0) {
    // Not one bid was accepted: its floor stays owned, and its owner asks again (as restoreCampaignBids).
    await prisma.adGroup.updateMany({ where: { id: group.id, bidsSuppressedAt: null, bidsGiveBackAt: at }, data: { bidsSuppressedAt: group.bidsSuppressedAt, bidsSuppressedBy: group.bidsSuppressedBy, bidsSuppressedFloorCents: group.bidsSuppressedFloorCents, bidsGiveBackAt: null, bidsGiveBackBy: null } })
  } else await closeGiveBack({ adGroupId })
  if (failed) logger.warn('[no-pause] ad group restore incomplete — the bids not taken stay remembered and are asked again', { adGroupId, failed, touched })
  logger.info('[no-pause] restored ad group bids', { adGroupId, targets: targets.length, touched, failed, waiting })
  return touched
}

/**
 * ADS AUTONOMY W4-6 — an ad group Claude's create-ad-group made at the floor (the builders' rule 2: born suppressed): its
 * planned default bid remembered when it starts below it, and — outside a campaign a person stopped with low bids — a
 * floor of its own held by the person who asked, the same marks suppressAdGroupBids leaves (W1-6b). So every campaign
 * restore and re-floor leaves it alone (an engine's too), and only its owner's give-back (restoreAdGroupBids: set-ad-group
 * op start) puts the planned bids back. Inside a campaign a person stopped, the memory joins that floor: restore-campaign
 * gives it back with the campaign's. Its keywords and targets remember theirs as each is created (rememberPlannedBid).
 */
export async function markAdGroupBornAtFloor(adGroupId: string, opts: { plannedDefaultCents: number | null; own: { floorCents: number; by: AdsActor } | null }): Promise<void> {
  const data = {
    ...(opts.plannedDefaultCents != null ? { suppressedFromBidCents: opts.plannedDefaultCents } : {}),
    ...(opts.own ? markOf(normaliseFloorCents(opts.own.floorCents), opts.own.by) : {}),
  }
  if (Object.keys(data).length) await prisma.adGroup.update({ where: { id: adGroupId }, data })
}

/** W4-6 — a keyword or target created at the floor remembers the bid planned for it (its floor's give-back puts it back). */
export async function rememberPlannedBid(adTargetId: string, plannedCents: number): Promise<void> {
  await prisma.adTarget.update({ where: { id: adTargetId }, data: { suppressedFromBidCents: plannedCents } })
}

/**
 * ADS AUTONOMY W3-3 — floor ONE ad group whose every product is out of stock (Claude's lower-ad-bids-for-stock, approved
 * like every ad change): suppressAdGroupBids' floor — its default bid and every keyword and target bid above the floor go
 * to it, each bid remembered BEFORE it moves, the ad group carrying its owner (W1-6b) — with the approval's change set and
 * the approver's own click (`manual`). Unlike suppressAdGroupBids it also floors what is still above the floor under its
 * own floor or a person's (a keyword added since, a lower stop bid now), and a memory is never overwritten. Inside a
 * campaign floored by anyone, or under an engine's own floor, it writes nothing (the tool leaves those first). A short
 * (not out) ad group is never floored here: its step down is a plain bid lowering (ads-stock.tools.ts). Returns how many
 * bids moved and how many writes were refused.
 */
export async function lowerAdGroupBids(
  adGroupId: string,
  opts: { actor: AdsActor; reason: string; floorCents: number; changeSetId?: string | null; manual?: boolean; applyImmediately?: boolean },
): Promise<{ moved: number; failed: number; /** Why its bids cannot go low (stop-truth.ts): nothing was marked. */ notStopped?: string }> {
  const group = await prisma.adGroup.findUnique({
    where: { id: adGroupId },
    select: { id: true, campaignId: true, defaultBidCents: true, suppressedFromBidCents: true, bidsSuppressedAt: true, bidsSuppressedBy: true, bidsGiveBackAt: true, campaign: { select: { bidsSuppressedAt: true, bidsGiveBackAt: true, ...STOP_SOURCE_SELECT } } },
  })
  if (!group || (group.campaign && isStopped(group.campaign))) return { moved: 0, failed: 0 }
  const no = noLowBidsWhy(group.campaign)
  if (no) return { moved: notStopped({ adGroupId }, no, opts), failed: 0, notStopped: no }
  if (isStopped(group) && group.bidsSuppressedBy !== opts.actor && !group.bidsSuppressedBy?.startsWith('user:')) return { moved: 0, failed: 0 }
  const floor = normaliseFloorCents(opts.floorCents)
  // The floor's owner stays the one who first floored it; a further floor only moves its stamp. One being lifted is in force
  // again, as this owner's.
  const mark = isStopped(group) ? { bidsSuppressedFloorCents: floor } : markOf(floor, opts.actor)
  // BB-8 — the bid brain owns its campaign: the stock floor is declared (its owner kept as above), and the brain floors
  // the bids on its next run. Nothing moved here.
  if (await ownedByBrain(group.campaignId)) {
    await prisma.adGroup.update({ where: { id: group.id }, data: mark })
    logger.info('[no-pause] stock floor declared in a campaign the bid brain owns — the brain floors its bids', { adGroupId, floor, by: opts.actor })
    return { moved: 0, failed: 0 }
  }
  await prisma.adGroup.update({ where: { id: group.id }, data: mark })
  const targets = await prisma.adTarget.findMany({ where: { adGroupId, isNegative: false, bidCents: { gt: floor } }, select: { id: true, adGroupId: true, bidCents: true, suppressedFromBidCents: true } })
  const { moved, failed } = await lowerBids(bidRows(group.defaultBidCents > floor ? [group] : [], targets), () => floor, (r) => r.remembered ?? r.bid, {
    actor: opts.actor, reason: opts.reason, applyImmediately: opts.applyImmediately ?? true, force: true, changeSetId: opts.changeSetId ?? null, manual: opts.manual,
  }, { what: 'stock floor' })
  logger.info('[no-pause] floored ad group bids for stock', { adGroupId, floor, moved, failed })
  return { moved, failed }
}

/**
 * The low-bid watch — put a stop's mark back above bids a write lowered and remembered, but whose campaign says nothing (a
 * run cut off before it marked it). As that write's own actor, floor and time, so its owner's next run finds it. No bid
 * moves. False when the campaign has a mark meanwhile.
 */
export async function markStopAgain(campaignId: string, stop: { by: string; floorCents: number; since: Date }): Promise<boolean> {
  const marked = await prisma.campaign.updateMany({ where: { id: campaignId, bidsSuppressedAt: null }, data: markOf(normaliseFloorCents(stop.floorCents), stop.by, stop.since) })
  if (marked.count) logger.info('[no-pause] a stop that lost its mark is marked again', { campaignId, by: stop.by, floor: stop.floorCents, since: stop.since })
  return marked.count > 0
}

/** A low, remembered bid whose campaign is not stopped (ads-low-bid-watch.service.ts lowWithoutStop). */
export interface LoneBid { entity: BidEntity; id: string; adGroupId: string; bid: number; remembered: number }

/**
 * The low-bid watch — give these bids of one campaign back alone, and nothing else of it: no mark, no other bid. Each to the
 * bid it remembers, inside today's limits and never above it, and only if it still is as it was read. Its memory goes when
 * Amazon holds it (settleLowBidWrite). Returns the bids written.
 */
export async function giveBackAlone(campaignId: string, bids: readonly LoneBid[], opts: { actor: AdsActor; reason: string; dryRun?: boolean; limit?: number; out?: GiveBackOut }): Promise<number> {
  const camp = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { ...STOP_COLUMNS, marketplace: true, type: true, adProduct: true } })
  if (!camp || isStopped(camp)) return 0
  const of = (entity: BidEntity) => bids.filter((b) => b.entity === entity).map((b) => b.id)
  const groups = await prisma.adGroup.findMany({ where: { id: { in: of('AD_GROUP') }, bidsSuppressedAt: null, suppressedFromBidCents: { not: null }, ...STILL_THERE }, select: { id: true, defaultBidCents: true, suppressedFromBidCents: true } })
  const targets = await prisma.adTarget.findMany({ where: { id: { in: of('AD_TARGET') }, adGroup: { bidsSuppressedAt: null }, suppressedFromBidCents: { not: null }, ...STILL_THERE }, select: { id: true, adGroupId: true, bidCents: true, suppressedFromBidCents: true } })
  const rows = bidRows(groups, targets).filter((r) => bids.some((b) => b.id === r.id && b.bid === r.bid && b.remembered === r.remembered))
  if (!rows.length) return 0
  const boundsOf = await giveBackBounds(campaignId, rows.map((r) => r.adGroupId))
  const backOf = (r: BidRow) => notAbove(r, heldGiveBack(r.remembered as number, r.bid, boundsOf(r.adGroupId), opts.reason, undefined), opts.reason, true)
  const no = await gateRefusals(rows.map((r) => ({ ...r, cents: backOf(r).cents })), camp, opts)
  const refused = no.all ?? [...no.rows.values()][0]
  const { written, failed, waiting, later } = await giveBackRows(no.all ? [] : rows.filter((r) => !no.rows.has(r.id)), backOf, { actor: opts.actor, applyImmediately: true, force: true, allowSbSd: true }, { what: 'given back alone', dryRun: opts.dryRun, limit: opts.limit })
  if (opts.out) Object.assign(opts.out, { failed: failed + (no.all ? rows.length : no.rows.size), waiting, ...(refused ? { refused } : {}), ...(later ? { later } : {}) })
  return written
}

/** The low-bid watch — lower what is above an ad group's own stop (a keyword added since, a low bid that never landed). Its owner stays. */
export async function finishAdGroupStop(adGroupId: string, opts: { actor: AdsActor; reason: string; dryRun?: boolean; limit?: number; out?: GiveBackOut }): Promise<number> {
  const group = await prisma.adGroup.findUnique({ where: { id: adGroupId }, select: { id: true, defaultBidCents: true, suppressedFromBidCents: true, bidsSuppressedAt: true, bidsSuppressedFloorCents: true, campaign: { select: { id: true, marketplace: true, type: true, adProduct: true } } } })
  if (!group || !isStopped(group)) return 0
  const floor = normaliseFloorCents(group.bidsSuppressedFloorCents)
  const targets = await prisma.adTarget.findMany({ where: { adGroupId, isNegative: false, bidCents: { gt: floor }, ...STILL_THERE }, select: { id: true, adGroupId: true, bidCents: true, suppressedFromBidCents: true } })
  const rows = bidRows(group.defaultBidCents > floor ? [group] : [], targets)
  if (!rows.length) return 0
  const no = await gateRefusals(rows.map((r) => ({ ...r, cents: floor })), group.campaign, { ...opts, lowers: true })
  if (opts.out && (no.all || no.rows.size)) Object.assign(opts.out, { failed: no.all ? rows.length : no.rows.size, refused: no.all ?? [...no.rows.values()][0] })
  if (no.all) return 0
  const writes = await writesOf(rows)
  const all = rows.filter((r) => !no.rows.has(r.id) && !waitBeforeRetry(floor, writes(r)))
  if (opts.dryRun) return all.length
  const due = all.slice(0, opts.limit ?? all.length)
  if (opts.out && due.length < all.length) opts.out.later = all.length - due.length
  return (await lowerBids(due, () => floor, (r) => r.remembered ?? r.bid, { actor: opts.actor, reason: opts.reason, applyImmediately: true, force: true, allowSbSd: true }, { what: 'finish ad group stop' })).moved
}

// BL.7 — base-bid deltaPct: scale every ad-group default + keyword bid by ±% from a STABLE
// remembered baseline (baseBidFromCents), so repeated ticks NEVER compound and a changed
// delta re-applies cleanly from the baseline. Independent of suppress/restore (different
// memory field), so the two compose. force:true lands the exact computed bid (deltaBidCents
// already floors at 2¢). Idempotent. Returns entities moved.
export async function applyBaseBidDelta(
  campaignId: string, deltaPct: number,
  // W1-5 — `holds`: a run's collector for the bids the ads strategy band held (its run line).
  opts: { actor: AdsActor; reason?: string; applyImmediately?: boolean; holds?: BidHoldLog; /** Its own second look. */ again?: boolean },
): Promise<number> {
  const reason = opts.reason ?? `rank base-bid ${deltaPct >= 0 ? '+' : ''}${deltaPct}%`
  const applyImmediately = opts.applyImmediately ?? true
  let touched = 0, changed = 0
  // W1-6b — never inside an ad group floored on its own: a base-bid move would lift its floor.
  // Nor on a bid a stop still holds low (its give-back was refused, say): the change would start from the stop's bid.
  const camp = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { marketplace: true } })
  const free = (r: { bid: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null }) => !isHeldLow({ ...r, bidCents: r.bid })
  // The baseline is saved with the hour's own bid, never before it: a write that gives way to a person's change that waits
  // left that change's number as the normal bid, also when the person stopped it.
  // A bid whose way back from a stop is not over yet: what is asked for from now on is the hour's bid.
  const remember = (r: { suppressedFromBidCents: number | null }, baseBidFromCents: number, want: number) => ({ baseBidFromCents, ...(r.suppressedFromBidCents != null ? { suppressedFromBidCents: want } : {}) })
  // Nor on a default bid not read from Amazon yet (0: ads-ad-group-bid-sync.service.ts): a change of nothing is a guess.
  const groups = (await prisma.adGroup.findMany({ where: { campaignId, bidsSuppressedAt: null, defaultBidCents: { gt: 0 } }, select: { id: true, defaultBidCents: true, baseBidFromCents: true, suppressedFromBidCents: true } })).filter((g) => free({ ...g, bid: g.defaultBidCents }))
  const targets = (await prisma.adTarget.findMany({ where: { adGroup: { campaignId, bidsSuppressedAt: null }, isNegative: false }, select: { id: true, bidCents: true, baseBidFromCents: true, suppressedFromBidCents: true, adGroupId: true } })).filter((t) => free({ ...t, bid: t.bidCents }))
  // W1-5 — every bid the delta sets is held inside the ads strategy band of its ad group first, so the write gate does
  // not refuse it (a forced lowering is exempt from the lowest bid there, and here). The reason names the row.
  const strategy = camp && (groups.length || targets.length)
    ? await strategyBidReader().forAdGroups([...new Set([...groups.map((g) => g.id), ...targets.map((t) => t.adGroupId)])].map((adGroupId) => ({ adGroupId, marketplace: camp.marketplace })))
    : new Map<string, { limits: StrategyBidLimits }>()
  const held = (want: number, current: number, adGroupId: string): { cents: number; reason: string } => {
    const c = clampToStrategy(want, strategy.get(adGroupId)?.limits ?? NO_LIMITS, { currentCents: current, forced: true })
    if (!c.held) return { cents: want, reason }
    opts.holds?.holds.push({ kind: 'base', side: c.held.side, source: strategyWords(c.held.limit.source), wantedCents: want, writtenCents: c.cents })
    return { cents: c.cents, reason: `${reason} — held to ${limitWords(c.held.side, c.held.limit)}` }
  }
  for (const g of groups) {
    const baseline = g.baseBidFromCents ?? g.defaultBidCents // stable baseline → no compounding
    const { cents: want, reason: why } = held(deltaBidCents(baseline, deltaPct), g.defaultBidCents, g.id)
    if (g.baseBidFromCents != null && g.defaultBidCents === want) continue // already at target
    try {
      const r = await updateAdGroupWithSync({ adGroupId: g.id, patch: { defaultBidCents: want }, actor: opts.actor, reason: why, applyImmediately, force: true, remember: remember(g, baseline, want), expected: asRead(bidRows([g], [])[0]!) })
      if (r.ok) touched++; else if (r.changedSince) changed++
    } catch (e) { logger.warn('[base-bid] delta group failed', { adGroupId: g.id, error: (e as Error).message }) }
  }
  for (const t of targets) {
    const baseline = t.baseBidFromCents ?? t.bidCents
    const { cents: want, reason: why } = held(deltaBidCents(baseline, deltaPct), t.bidCents, t.adGroupId)
    if (t.baseBidFromCents != null && t.bidCents === want) continue
    try {
      const r = await updateAdTargetWithSync({ adTargetId: t.id, patch: { bidCents: want }, actor: opts.actor, reason: why, applyImmediately, force: true, remember: remember(t, baseline, want), expected: asRead(bidRows([], [t])[0]!) })
      if (r.ok) touched++; else if (r.changedSince) changed++
    } catch (e) { logger.warn('[base-bid] delta target failed', { adTargetId: t.id, error: (e as Error).message }) }
  }
  // A row that moved while this ran (a way back that landed, a person's new bid) is looked at once more, from what it is now (its holds are told already).
  if (changed && !opts.again) return touched + await applyBaseBidDelta(campaignId, deltaPct, { ...opts, holds: undefined, again: true })
  if (touched) logger.info('[base-bid] applied delta', { campaignId, deltaPct, touched })
  return touched
}

// BL.7 — give an hour's base-bid change back: each bid goes to its remembered baseline (±%, a fixed base bid, a classic
// multiplier). Forgotten late, as a stop's memory: the worker clears the baseline once Amazon holds it (low-bid-memory.ts),
// so a refused or failed give-back is asked again on the next call.
// While a stop holds a bid, nothing is sent — it would lift the bid inside a low hour — and the baseline becomes what the
// stop gives back: the bid the hour had set is over, and must not come back after the stop.
export async function revertBaseBidDelta(
  campaignId: string,
  // W1-5 — `holds` as in restoreCampaignBids: a give-back held inside the bounds that bind it is named in the run line.
  // W4-1 — `changeSetId` as in restoreCampaignBids: optional, additive (a Claude request's give-back names its approval).
  // `only` — the ad group defaults, or the targets, alone (a fixed-bid hour holds the ad groups' and gives the targets' back).
  opts: { actor: AdsActor; reason?: string; applyImmediately?: boolean; holds?: BidHoldLog; changeSetId?: string | null; only?: BidEntity; out?: GiveBackOut; /** At most this many writes now (`out.later`: the rest). */ limit?: number; /** Its own second look. */ again?: boolean },
): Promise<number> {
  const reason = opts.reason ?? 'rank base-bid delta cleared → restore baseline'
  // W1-6b — an ad group floored on its own stays low: nothing is sent, and its own stop learns the normal bids as a campaign's does.
  const groups = opts.only === 'AD_TARGET' ? [] : await prisma.adGroup.findMany({ where: { campaignId, baseBidFromCents: { not: null } }, select: { id: true, baseBidFromCents: true, defaultBidCents: true, suppressedFromBidCents: true } })
  const targets = opts.only === 'AD_GROUP' ? [] : await prisma.adTarget.findMany({ where: { adGroup: { campaignId }, baseBidFromCents: { not: null } }, select: { id: true, baseBidFromCents: true, bidCents: true, suppressedFromBidCents: true, adGroupId: true } })
  if (!groups.length && !targets.length) return 0
  const base = new Map([...groups, ...targets].map((r) => [r.id, r.baseBidFromCents as number]))
  const rows = bidRows(groups, targets)
  const stop = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { bidsSuppressedAt: true } })
  const ownStops = new Set((await prisma.adGroup.findMany({ where: { campaignId, bidsSuppressedAt: { not: null } }, select: { id: true } })).map((g) => g.id))
  const low = rows.filter((r) => (stop && isStopped(stop)) || ownStops.has(r.adGroupId) || isHeldLow({ bidCents: r.bid, suppressedFromBidCents: r.remembered }))
  let moved = 0
  for (const r of low) {
    try { moved += 1 - (await handBaseline(r, base.get(r.id)!)).count }
    catch (e) { logger.warn('[base-bid] could not hand a baseline to the stop that holds the bid — kept', { entity: r.entity, id: r.id, error: (e as Error).message }) }
  }
  // The stop was lifted, or a bid changed, while this ran: these rows are looked at once more as they are now.
  if (moved && !opts.again) return revertBaseBidDelta(campaignId, { ...opts, again: true })
  const due = rows.filter((r) => !low.includes(r))
  // W1-5 — the baseline held inside the bounds that bind this write, like a restore (heldGiveBack): a refused revert
  // left the delta's bid in place and retried every run.
  const boundsOf = due.length ? await giveBackBounds(campaignId, due.map((r) => r.adGroupId)) : null
  const writes = await writesOf(due)
  let touched = 0, failed = 0, waiting = 0, sent = 0, later = 0, changed = 0
  for (const r of due) {
    if (sent >= (opts.limit ?? Infinity)) { later++; waiting++; continue }
    const was = { baseBidFromCents: base.get(r.id)! }
    try {
      const back = heldGiveBack(was.baseBidFromCents, r.bid, boundsOf!(r.adGroupId), reason, opts.holds)
      const step = giveBackStep({ bid: r.bid, want: back.cents, writes: writes(r) })
      if (step.do === 'forget') { await forgetOnRow(r, r.bid, was); touched++; continue }
      if (step.do === 'wait') { waiting++; continue }
      sent++
      const res = await writeBid(r, back.cents, { actor: opts.actor, reason: back.reason, applyImmediately: opts.applyImmediately ?? true, force: true, lowBid: 'base-back', expected: asRead(r), ...(step.resync ? { forceResync: true } : {}), ...(opts.changeSetId ? { changeSetId: opts.changeSetId } : {}) })
      if (res.error === STOPPED_AGAIN) { waiting++; break } // a stop came meanwhile: the next call hands it the baselines
      if (res.changedSince) { changed++; continue }
      if (res.ok) touched++
      if (res.ok && res.outboundQueueId) waiting++
      else if (res.ok && res.error === 'no_changes' && !(await landedMeanwhile(r, back.cents))) waiting++
      else if (res.ok || res.error === 'not_found') await forgetOnRow(r, back.cents, was)
      else failed++
    } catch (e) { failed++; logger.warn('[base-bid] revert failed — the baseline is kept, asked again later', { entity: r.entity, id: r.id, error: (e as Error).message }) }
  }
  // At once, not at the next run: a plan that was deleted has no next run.
  if (changed && !opts.again) return touched + await revertBaseBidDelta(campaignId, { ...opts, again: true, ...(opts.limit != null ? { limit: Math.max(0, opts.limit - sent) } : {}) })
  waiting += changed
  if (opts.out) { opts.out.failed += failed; opts.out.waiting += waiting; if (later) opts.out.later = later }
  if (touched) logger.info('[base-bid] reverted delta', { campaignId, touched, waiting, failed })
  return touched
}

/**
 * The low-bid watch — an hour's base bid whose way back was asked and did not land: asked again. One nobody ever asked back
 * (an hour still in force, a leftover of a plan that is gone) is not touched here. Returns the bids written.
 */
export async function retryRefusedBaseBids(campaignId: string, opts: { actor: AdsActor; reason: string; dryRun?: boolean; limit?: number; out?: GiveBackOut }): Promise<number> {
  const groups = await prisma.adGroup.findMany({ where: { campaignId, bidsSuppressedAt: null, baseBidFromCents: { not: null }, ...STILL_THERE }, select: { id: true, baseBidFromCents: true, defaultBidCents: true, suppressedFromBidCents: true } })
  const targets = await prisma.adTarget.findMany({ where: { adGroup: { campaignId, bidsSuppressedAt: null }, baseBidFromCents: { not: null }, ...STILL_THERE }, select: { id: true, adGroupId: true, baseBidFromCents: true, bidCents: true, suppressedFromBidCents: true } })
  const base = new Map([...groups, ...targets].map((r) => [r.id, r.baseBidFromCents as number]))
  const rows = bidRows(groups, targets)
  const writes = await writesOf(rows)
  const asked = rows.filter((r) => { const last = writes(r)[0]; return !!last && (last.state === 'FAILED' || last.state === 'CANCELLED') && last.intendedCents === base.get(r.id) && last.previousCents === r.bid })
  if (opts.dryRun) return asked.filter((r) => !waitBeforeRetry(base.get(r.id)!, writes(r))).length
  return asked.length ? revertBaseBidDelta(campaignId, { actor: opts.actor, reason: opts.reason, limit: opts.limit, out: opts.out }) : 0
}
