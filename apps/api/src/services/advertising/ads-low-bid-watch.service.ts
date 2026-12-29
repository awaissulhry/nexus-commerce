/**
 * The low-bid watch: one look, every 15 minutes, at every stop that lowers bids instead of pausing — whoever set it. Two
 * parts, and they are not the same thing:
 *
 *   finishGiveBacks    A stop somebody lifted, whose bids are not all back at Amazon: they are asked again until Amazon holds
 *                      them. Nothing is decided here (the owner of the stop, or a person, did that), so it always runs, and
 *                      it alone looks at them. A lift still open after an hour is told once: how many are back, how many not.
 *   runLowBidWatch     What nobody sees: a stop that was cut off, a keyword added since, a stop whose owner is gone. This is
 *                      a decision, so NEXUS_ADS_LOW_BID_WATCH says how far it may go: `tell` (default) writes nothing and
 *                      lists what it would do, campaign by campaign, with the number of bids and the reason; `act` does
 *                      exactly that; `off` does not look.
 *
 * What the watch finds, stop by stop:
 *   owner gone        a rule deleted, switched off, edited away from the campaign, or past its low hours without "normal
 *                     bids" hours; a stock stop whose products sell again — the bids are given back
 *   in force          a bid above the stop's comes down (a low bid that never landed, a keyword added since). Only under a stop
 *                     of the whole campaign, or of the whole ad group: its mark says so.
 *   lost its mark     the bids of a campaign went low together, by one writer, and the campaign does not say that it is
 *                     stopped: the mark is put back as that writer's, and its owner decides. Never for less than that.
 *   one bid alone     low and remembered, but its campaign is not stopped: given back alone when its writer let go of it,
 *                     else told. It never says anything about the other bids of the campaign.
 *   somebody's call   told: a leftover of an hourly plan on a LIVE campaign (Owner, 2026-10-04: a person gives those back), a
 *                     stop whose engine is switched off (every engine) or unknown, a give-back that is still refused.
 *
 *   the brain stopped a campaign it runs, by a person's switch (brain/kill-switch.ts): it still ends its own floors, and every one that is low is told.
 *
 * What it never does: raise a bid above the one remembered or past a limit in force today (it is held to both); lift a
 * person's stop; write to a paused campaign or an archived keyword; write while ads automation is stopped, except to lower;
 * write to a campaign the bid brain runs. Before it writes it asks the write gate, so a lock costs a question, not one
 * refused write per bid. What one run writes is limited (runLimit), so the anomaly breaker, which halts every ads engine, is
 * never near; the finishing has a limit of its own, so it is quick and takes nothing from the engine that lowered. Every step can run again: an interrupted run is finished by the next.
 */
import { Prisma } from '@prisma/client'
import { SPONSORED_DISPLAY, SPONSORED_PRODUCTS, adProductOf } from '@nexus/shared/ads-ad-product'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import type { AdsActor } from './ads-mutation.service.js'
import {
  finishAdGroupStop, giveBackAlone, handMarkToStopHold, lowestStopFloor, markStopAgain, newGiveBackOut, normaliseFloorCents, openStopHolds,
  refloorCampaignBids, restoreAdGroupBids, restoreCampaignBids, retryRefusedBaseBids, type GiveBackOut, type LoneBid,
} from './ads-bid-suppression.service.js'
import { allowChange, engineGuardNote, nothingHeld, openEngineGuard, type ChangeKind, type EngineGuard, type EngineGuardReport } from './ads-engine-guard.js'
import { breakerLimits, engineForActor, engineLabel, type BreakerBucket, type EngineKey } from './ads-engine-actors.js'
import { brainYieldsTo } from './ads-write-gate.js'
import { brainOwnedCampaignIds } from './bid-brain/live.js'
import { STOP_HOLD_KIND } from './bid-brain/facts.js'
import { lanesWaited } from './bid-brain/stop-recipe.js'
import { STILL_THERE, closeGiveBack, refusedBids, type RefusedBid } from './low-bid-memory.js'
import { lastBidsAtAmazon } from './refused-wish.js'
import { isHeldLow } from './normal-bid.js'
import { planWantsLow } from './plan-wants-low.js'
import { floorOwnerWords, isRankOwnedFloor, rankHeldNow, releaseWaitWhy } from './rank-release.service.js'
import { ruleLetGo } from './rule-low-hours.js'

export const LOW_BID_WATCH_ACTOR: AdsActor = 'automation:low-bid-watch'
export const LOW_BID_FINISH_ACTOR: AdsActor = 'automation:low-bid-finish'
export type LowBidWatchMode = 'act' | 'tell' | 'off'
/** `tell` until the Owner says that it may act. */
export function lowBidWatchMode(env: string | undefined = process.env.NEXUS_ADS_LOW_BID_WATCH): LowBidWatchMode {
  const v = (env ?? '').trim().toLowerCase()
  return v === 'off' || v === 'act' ? v : 'tell'
}

/** Why a step waits while the switch says `tell`, in a person's words. */
const ONLY_TELLS = 'the watch only tells: it may not act yet'

const MINUTE = 60_000
/** A stop, or a lift, younger than this is still on its way, or set by a check that flaps; it is left to its owner. */
const SETTLE_MS = 15 * MINUTE
/** As the stock guard's own lift (ads-retail-readiness.service.ts): a product that comes and goes is not followed. */
const STOCK_STOP_MIN_AGE_MS = 120 * MINUTE
/** A bid alone at a low bid is looked at after this: its campaign's stop may have been lifted a moment ago. */
const ALONE_MIN_AGE_MS = 120 * MINUTE
/** A lift still open after this is told. */
const TELL_OPEN_AFTER_MS = 60 * MINUTE

/**
 * How many bids one run may write under one author. The breaker halts ALL ads automation when an author's writes of the last
 * hour pass its limit (ads-anomaly-guard.service.ts). So a run writes at most a tenth of that limit, and none that would
 * bring the last hour above half of it, whoever wrote the others. A campaign with more bids goes on in the next runs.
 */
export const runLimit = (bucket: BreakerBucket): number => Math.max(1, Math.floor(breakerLimits()[bucket] / 10))
class Spread {
  private readonly used = new Map<BreakerBucket, number>()
  private constructor(private readonly lastHour: ReadonlyMap<BreakerBucket, number>) {}
  static async open(now: Date): Promise<Spread> {
    const { engineWritesSince } = await import('./ads-anomaly-guard.service.js')
    return new Spread(new Map((await engineWritesSince(new Date(now.getTime() - 60 * MINUTE))).map((e) => [e.engine, e.writes])))
  }
  private readonly bucket = (actor: string): BreakerBucket => engineForActor(actor) ?? 'unknown'
  left(actor: string): number {
    const b = this.bucket(actor), used = this.used.get(b) ?? 0
    return Math.max(0, Math.min(runLimit(b), Math.floor(breakerLimits()[b] / 2) - (this.lastHour.get(b) ?? 0)) - used)
  }
  use(actor: string, n: number): void { const b = this.bucket(actor); this.used.set(b, (this.used.get(b) ?? 0) + n) }
}

export type WatchOutcome = 'asked-again' | 'given-back' | 'given-back-alone' | 'lowered' | 'mark-repaired' | 'told'
export interface WatchFinding {
  campaignId: string
  name: string
  outcome: WatchOutcome
  /** Why, in words a person reads. */
  why: string
  /** How many bids it is about: what `act` writes (now, and in the next runs when it is a long campaign), or that wait for a person. */
  bids: number
  /** Bids written (0: told only, refused, or waiting for Resume). */
  writes: number
  /** Not done now, and why: ads automation stopped, a cap, the write gate's refusal, or the watch is on `tell`. */
  waits?: string
}
export interface LowBidWatchResult { mode: LowBidWatchMode; stops: number; findings: WatchFinding[]; guard?: EngineGuardReport }

/** One thing the watch would write: `count` says how much, `write` does it (at most `limit` bids now). Nothing for `told`. */
interface Step {
  campaignId: string
  name: string
  market: string | null
  outcome: Exclude<WatchOutcome, 'told'>
  kind: ChangeKind
  why: string
  count: (out: GiveBackOut) => Promise<number>
  write: (limit: number, out: GiveBackOut) => Promise<number>
  /** Whose write it is (the watch's own, unless a safety owner's: brainYieldsTo). */
  actor: AdsActor
}

const CAMPAIGN = {
  id: true, name: true, status: true, marketplace: true, type: true, adProduct: true, bidsSuppressedAt: true, bidsSuppressedBy: true, bidsSuppressedFloorCents: true, bidsGiveBackAt: true, bidsGiveBackBy: true,
} as const
type CampaignRow = Awaited<ReturnType<typeof stoppedCampaigns>>[number]
const stoppedCampaigns = () => prisma.campaign.findMany({ where: { bidsSuppressedAt: { not: null }, status: { not: 'ARCHIVED' } }, select: CAMPAIGN, orderBy: { bidsSuppressedAt: 'asc' } })

/** Which campaigns' bids a stop really lowered: Sponsored Products, and a Sponsored Display one a person stopped (Claude's stop). */
const lowersHere = (c: CampaignRow) => {
  const product = adProductOf(c) ?? SPONSORED_PRODUCTS
  return product === SPONSORED_PRODUCTS || (product === SPONSORED_DISPLAY && !!c.bidsSuppressedBy?.startsWith('user:'))
}
/** A campaign that does not serve is written when it does: nothing is sent to a paused one. */
const serves = (c: { status: unknown }) => String(c.status) === 'ENABLED'
/** What a give-back that wrote nothing waits for. */
const refusedWords = (back: GiveBackOut) =>
  back.refused ?? (back.failed ? `${back.failed} bid(s) were not accepted (a bid limit in force today, say)` : undefined)
const liftedWords = (at: Date, by: string | null) => `its stop was lifted ${sinceWords(at)}${by ? ` by ${floorOwnerWords(by)}` : ''}`
const sinceWords = (at: Date) => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`
const olderThan = (at: Date, ms: number, now: Date) => now.getTime() - at.getTime() >= ms

/** One run: `act` does each step under the account dial, the caps and the run limit; `tell` only counts it. */
class Run {
  constructor(readonly guard: EngineGuard | null, readonly now: Date, readonly findings: WatchFinding[], readonly spread: Spread | null) {}

  /** One campaign that cannot be read never stops the rest. */
  async each(what: string, work: () => Promise<unknown>): Promise<void> {
    try { await work() } catch (e) { logger.warn('[low-bid-watch] skipped — the next run looks again', { what, error: (e as Error).message }) }
  }

  tell(c: { id: string; name: string }, why: string, bids: number, waits?: string): void {
    this.findings.push({ campaignId: c.id, name: c.name, outcome: 'told', why, bids, writes: 0, ...(waits ? { waits } : {}) })
  }

  async step(s: Step): Promise<void> {
    const out = newGiveBackOut()
    const say = (bids: number, writes: number, waits?: string) => {
      if (bids || waits) this.findings.push({ campaignId: s.campaignId, name: s.name, outcome: s.outcome, why: s.why, bids, writes, ...(waits ? { waits } : {}) })
    }
    /** Counted, not written: why it waits, or what refuses every bid. */
    const count = async (why: string) => { const bids = await s.count(out); say(bids || out.failed, 0, bids || this.guard ? (bids || out.failed ? why : undefined) : refusedWords(out)) }
    if (!this.guard) return count(ONLY_TELLS)
    const permit = this.guard.permit({ market: s.market })
    const held = nothingHeld()
    const spread = this.spread!
    const limit = spread.left(s.actor)
    if (!allowChange(true, permit, held, s.kind) || limit <= 0) {
      this.guard.settle(permit, 0, held)
      return count(limit <= 0 ? 'enough was written for now: it goes on in one of the next runs' : permit.capped ? 'today\'s or this run\'s limit of changes is reached' : `ads automation is stopped (${this.guard.report().why})`)
    }
    let writes = 0
    try { writes = await s.write(limit, out) } finally { spread.use(s.actor, writes); this.guard.settle(permit, writes, held) }
    say(writes + (out.later ?? 0) || out.failed, writes, out.later ? `${out.later} more in the next runs` : refusedWords(out))
  }
}

/**
 * Whose name a give-back is finished under: the finishing's own, or — a safety check passes a lever the brain owns — that
 * owner's with `-finish`. Never the engine's name itself: its breaker limit is for what it decides (ads-engine-actors.ts).
 */
export const finishActorOf = (by: string | null): AdsActor => {
  const own = `${by}-finish`
  return by && by !== 'automation:bid-brain' && engineForActor(own) === 'low-bid-finish' && brainYieldsTo({ actor: own, manual: false, isSuppression: false }) ? own as AdsActor : LOW_BID_FINISH_ACTOR
}

// ── Finishing what was lifted ────────────────────────────────────────────────────────────────────────────────────────

/** Every give-back that is under way: campaigns, ad groups, and an hour's base bids whose way back did not land. */
async function giveBacksUnderWay(run: Run): Promise<void> {
  const lifted = { bidsSuppressedAt: null, bidsGiveBackAt: { lt: new Date(run.now.getTime() - SETTLE_MS) } } // a younger one's first try is still on its way
  const campaigns = await prisma.campaign.findMany({ where: { ...lifted, status: { not: 'ARCHIVED' } }, select: CAMPAIGN, orderBy: { bidsGiveBackAt: 'asc' } })
  const groups = await prisma.adGroup.findMany({ where: { ...lifted, ...STILL_THERE, campaign: { status: { not: 'ARCHIVED' }, bidsSuppressedAt: null } }, select: { id: true, name: true, bidsGiveBackAt: true, bidsGiveBackBy: true, campaign: { select: CAMPAIGN } } })
  const owned = await brainOwnedCampaignIds([...new Set([...campaigns.map((c) => c.id), ...groups.map((g) => g.campaign.id)])])
  const why = (at: Date, by: string | null) => `${liftedWords(at, by)}, and these bids are not back at Amazon yet`
  for (const c of campaigns) {
    await run.each(c.name, async () => {
      // The brain took the campaign over since: what is left of the stop goes, and the brain puts the bids back.
      if (owned.has(c.id)) { if (run.guard) await restoreCampaignBids(c.id, { actor: LOW_BID_FINISH_ACTOR, reason: 'lifted before the bid brain took the campaign' }); return }
      if (!serves(c)) return
      const actor = finishActorOf(c.bidsGiveBackBy)
      const opts = { actor, reason: `asked again: ${why(c.bidsGiveBackAt!, c.bidsGiveBackBy)}`, allowSbSd: true, neverAbove: true }
      await run.step({
        campaignId: c.id, name: c.name, market: c.marketplace, outcome: 'asked-again', kind: 'restore', why: why(c.bidsGiveBackAt!, c.bidsGiveBackBy), actor,
        count: (out) => restoreCampaignBids(c.id, { ...opts, dryRun: true, out }), write: (limit, out) => restoreCampaignBids(c.id, { ...opts, limit, out }),
      })
    })
  }
  for (const g of groups) {
    if (owned.has(g.campaign.id) || !serves(g.campaign)) continue
    await run.each(g.name, async () => {
      const actor = finishActorOf(g.bidsGiveBackBy)
      const opts = { actor, reason: `asked again: ${why(g.bidsGiveBackAt!, g.bidsGiveBackBy)}`, neverAbove: true }
      await run.step({
        campaignId: g.campaign.id, name: `${g.campaign.name} / ${g.name}`, market: g.campaign.marketplace, outcome: 'asked-again', kind: 'restore', why: `the ad group: ${why(g.bidsGiveBackAt!, g.bidsGiveBackBy)}`, actor,
        count: (out) => restoreAdGroupBids(g.id, { ...opts, dryRun: true, out }), write: (limit, out) => restoreAdGroupBids(g.id, { ...opts, limit, out }),
      })
    })
  }
  await run.each('ways back of the brain', () => brainsWaysBack(run))
  await run.each('base bids', () => refusedBaseBids(run))
  await run.each('places and bidding types', () => settingsThatGaveWay(run))
}

/** The Brain had lowered this bid and asked for the old one again, and it did not arrive. Asked again by the finishing since: still that way back. */
const brainAskedBack = (l: Lowering | undefined): boolean => l?.askedBy != null && isBidBrain(l.actor) && (isBidBrain(l.askedBy) || l.askedBy === LOW_BID_FINISH_ACTOR)
const isBidBrain = (actor: string): boolean => engineForActor(actor) === 'bid-brain'
/** What the line in the changes says first. */
const SENT_AGAIN = 'Nexus sent it again, because it had not arrived'

/**
 * A bid that the Brain had lowered and gave back, whose way back did not land, on a campaign that the Brain does not run any more: nobody asked for it again,
 * and it stayed at 2 cents. Nothing is decided here, as with a stop that was lifted: the Brain itself had asked for the old bid. A leftover that nobody
 * asked back stays with a person (aloneOrTold), and where the Brain runs, it asks again itself. Not while a stop, an old one or a person holds the bid.
 */
async function brainsWaysBack(run: Run): Promise<void> {
  const low = await lowRows(), owned = await brainOwnedCampaignIds([...low.keys()])
  const held = new Set((await prisma.bidHold.findMany({ where: { campaignId: { in: [...low.keys()] }, targetId: null, kind: STOP_HOLD_KIND, endedAt: null }, select: { campaignId: true } })).map((h) => h.campaignId))
  for (const [campaignId, rows] of low) {
    if (owned.has(campaignId) || held.has(campaignId)) continue
    await run.each(campaignId, async () => {
      const lowered = await loweringsOf(rows), mine = rows.filter((r) => brainAskedBack(lowered.get(r.id)))
      const c = mine.length ? await prisma.campaign.findUnique({ where: { id: campaignId }, select: { name: true, marketplace: true } }) : null
      if (!c) return
      const why = 'the Brain had lowered and given back these bids, and does not run the campaign any more', opts = { actor: LOW_BID_FINISH_ACTOR, reason: `${SENT_AGAIN}: the Brain had lowered this bid and given it back, and does not run the campaign any more` }
      await run.step({
        campaignId, name: c.name, market: c.marketplace, outcome: 'asked-again', kind: 'restore', why, actor: LOW_BID_FINISH_ACTOR,
        count: (out) => giveBackAlone(campaignId, mine, { ...opts, dryRun: true, out }), write: (limit, out) => giveBackAlone(campaignId, mine, { ...opts, limit, out }),
      })
    })
  }
}

/**
 * The places and the bidding type a stop had saved, whose way back gave way to a person's change that was on its way, or met a
 * closed campaign: the bids are back, so no restore looks at the campaign any more. Only those: a way back that was refused waits
 * for the next restore.
 */
async function settingsThatGaveWay(run: Run): Promise<void> {
  const rows = await prisma.campaign.findMany({
    where: { OR: [{ suppressedFromPlacements: { not: Prisma.DbNull } }, { suppressedFromBiddingStrategy: { not: null } }], bidsSuppressedAt: null, bidsGiveBackAt: null, status: 'ENABLED' },
    select: { ...CAMPAIGN, suppressedFromPlacements: true, suppressedFromBiddingStrategy: true },
  })
  if (!rows.length) return
  const owned = await brainOwnedCampaignIds(rows.map((c) => c.id))
  const { giveBackStopMemory, lanesRest, lanesStillClosed } = await import('./bid-brain/stop-memory.js')
  for (const c of rows) {
    if (owned.has(c.id) || !((lanesWaited(c.suppressedFromPlacements) && !lanesRest(c.suppressedFromPlacements, run.now)) || (c.suppressedFromBiddingStrategy && (await personChangedTheType(c.id, run.now))))) continue
    if (await lanesStillClosed(c, LOW_BID_FINISH_ACTOR, run.now)) continue
    const why = 'the places and the bidding type from before a stop still wait'
    await run.step({
      campaignId: c.id, name: c.name, market: c.marketplace, outcome: 'asked-again', kind: 'restore', why, actor: LOW_BID_FINISH_ACTOR,
      count: async () => 0,
      write: async (_limit, out) => {
        const r = await giveBackStopMemory(c.id, { actor: LOW_BID_FINISH_ACTOR, reason: `asked again: ${why}` })
        if (r.refused.length) Object.assign(out, { failed: r.refused.length, refused: r.refused[0] })
        return r.sent
      },
    })
  }
}
const personChangedTheType = async (campaignId: string, now: Date): Promise<boolean> =>
  (await prisma.adMutation.count({ where: { entityType: 'CAMPAIGN', entityId: campaignId, field: 'biddingStrategy', actor: { startsWith: 'user:' }, createdAt: { gt: new Date(now.getTime() - 24 * 60 * MINUTE) } } })) > 0

/** An hour's base bid whose way back was asked and did not land, on a campaign no plan looks at every quarter of an hour. */
async function refusedBaseBids(run: Run): Promise<void> {
  const [groups, targets] = await Promise.all([
    prisma.adGroup.findMany({ where: { baseBidFromCents: { not: null }, ...STILL_THERE }, select: { campaignId: true }, distinct: ['campaignId'] }),
    prisma.adTarget.findMany({ where: { baseBidFromCents: { not: null }, ...STILL_THERE }, select: { adGroup: { select: { campaignId: true } } } }),
  ])
  const ids = [...new Set([...groups.map((g) => g.campaignId), ...targets.map((t) => t.adGroup.campaignId)])]
  if (!ids.length) return
  const { held, unknown } = await rankHeldNow()
  if (unknown) return
  const free = await prisma.campaign.findMany({ where: { id: { in: ids.filter((id) => !held.has(id)) }, status: 'ENABLED', bidsSuppressedAt: null }, select: CAMPAIGN })
  const owned = await brainOwnedCampaignIds(free.map((c) => c.id))
  for (const c of free) {
    if (owned.has(c.id)) continue
    const opts = { actor: LOW_BID_FINISH_ACTOR, reason: 'asked again: an hour\'s base bid had not gone back' }
    await run.step({
      campaignId: c.id, name: c.name, market: c.marketplace, outcome: 'asked-again', kind: 'restore', why: 'an hour\'s base bid had not gone back', actor: LOW_BID_FINISH_ACTOR,
      count: () => retryRefusedBaseBids(c.id, { ...opts, dryRun: true }), write: (limit, out) => retryRefusedBaseBids(c.id, { ...opts, limit, out }),
    })
  }
}

export interface FinishResult { findings: WatchFinding[]; /** Bids Amazon refuses for good: told by name, and no longer waited for. */ refused: Array<RefusedBid & { campaignId: string; campaign: string }> }

/**
 * Ask again for every bid whose stop somebody lifted and that Amazon does not hold yet. While ads automation is stopped they
 * wait (a raise would be refused). A bid Amazon refuses for good, twice, hours apart, is told by name — campaign, keyword,
 * Amazon's reason — and the lift is closed without it; the bid keeps what it remembers.
 */
export async function finishGiveBacks(opts: { now?: Date } = {}): Promise<FinishResult> {
  const now = opts.now ?? new Date()
  const out: FinishResult = { findings: [], refused: [] }
  await giveBacksUnderWay(new Run(await openEngineGuard('low-bid-finish', { now }), now, out.findings, await Spread.open(now)))
  const open = { bidsSuppressedAt: null, bidsGiveBackAt: { not: null } }
  const campaigns = await prisma.campaign.findMany({ where: { ...open, status: { not: 'ARCHIVED' } }, select: { id: true, name: true } })
  const groups = await prisma.adGroup.findMany({ where: { ...open, ...STILL_THERE, campaign: { status: { not: 'ARCHIVED' } } }, select: { id: true, campaign: { select: { id: true, name: true } } } })
  const known = new Set<string>()
  const close = async (stop: { campaignId: string } | { adGroupId: string }, c: { id: string; name: string }) => {
    const refused: RefusedBid[] = []
    await closeGiveBack(stop, { now, refused, older: lastBidsAtAmazon })
    for (const r of refused) if (!known.has(r.id)) { known.add(r.id); out.refused.push({ ...r, campaignId: c.id, campaign: c.name }) }
  }
  for (const g of groups) await close({ adGroupId: g.id }, g.campaign).catch(() => undefined)
  for (const c of campaigns) await close({ campaignId: c.id }, c).catch(() => undefined)
  const told = await tellOpenLifts(out.findings, now).catch((e) => { logger.warn('[low-bid-watch] open lifts could not be told', { error: (e as Error).message }); return new Set<string>() })
  await tellPeople(out.findings.filter((f) => !told.has(f.campaignId)), now)
  if (out.refused.length) {
    await notice('ads_low_bids_refused', 'warn', `Amazon refuses the old bid of ${plural(out.refused.length, 'keyword')}: ${out.refused.length === 1 ? 'it stays' : 'they stay'} low`,
      out.refused.slice(0, 10).map((r) => `${r.campaign} · ${r.name}: ${euros(r.bidCents)} now, ${r.unknown ? `Amazon refuses ${euros(r.wantCents)}, and nobody knows an older bid: set the bid on the Bid page` : `${euros(r.wantCents)} before`}. Amazon says: ${amazonSays(r.why)}`).join('\n') + (out.refused.length > 10 ? `\nand ${out.refused.length - 10} more` : ''),
      out.refused.map((r) => r.campaignId))
  }
  return out
}

// ── The watch ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One run in the business the caller is in. Never throws for one campaign: it is logged, and the next run looks again. */
export async function runLowBidWatch(opts: { now?: Date; mode?: LowBidWatchMode } = {}): Promise<LowBidWatchResult> {
  const now = opts.now ?? new Date()
  const mode = opts.mode ?? lowBidWatchMode()
  const out: LowBidWatchResult = { mode, stops: 0, findings: [] }
  if (mode === 'off') return out
  const guard = mode === 'act' ? await openEngineGuard('low-bid-watch', { now }) : null
  const run = new Run(guard, now, out.findings, guard ? await Spread.open(now) : null)

  const campaigns = await stoppedCampaigns()
  out.stops = campaigns.length
  const owned = await brainOwnedCampaignIds(campaigns.map((c) => c.id))
  const holds = await openStopHolds(campaigns.map((c) => c.id))
  const asleep = await sleepingOwners(campaigns)
  for (const c of campaigns) {
    if (owned.has(c.id) || !serves(c) || !olderThan(c.bidsSuppressedAt!, SETTLE_MS, now)) continue
    await run.each(c.name, async () => {
      const gone = await letGo(c, now)
      const next = holds.get(c.id)
      if (gone && next) {
        // Another stop was kept beside it: that one holds the campaign now, and its owner lifts it. No bid moves.
        const done = !!guard && (await handMarkToStopHold(c.id, LOW_BID_WATCH_ACTOR))
        out.findings.push({ campaignId: c.id, name: c.name, outcome: 'mark-repaired', why: `${gone}, but ${next.map((by) => floorOwnerWords(by)).join(' and ')} stopped the campaign too: the stop is theirs now`, bids: 0, writes: 0, ...(done ? {} : { waits: ONLY_TELLS }) })
        return
      }
      if (gone) {
        if (guard && (await planWantsLow([c.id])).has(c.id)) return // low now by its hourly plan: given back at the first look after that hour
        const back = { actor: LOW_BID_WATCH_ACTOR, reason: `low-bid watch: ${gone} → bids given back`, allowSbSd: true, neverAbove: true, askFirst: true }
        await run.step({
          campaignId: c.id, name: c.name, market: c.marketplace, outcome: 'given-back', kind: 'restore', why: gone, actor: LOW_BID_WATCH_ACTOR,
          count: (o) => restoreCampaignBids(c.id, { ...back, dryRun: true, out: o }), write: (limit, o) => restoreCampaignBids(c.id, { ...back, limit, out: o }),
        })
        return
      }
      const sleeps = asleep(c)
      if (sleeps) run.tell(c, sleeps, await lowBidsOf(c.id))
      await lowerUnderStop(run, c, holds.has(c.id))
    })
  }
  await run.each('ad groups stopped on their own', () => ownStops(run))
  await run.each('stops with no mark', () => unmarkedHolds(run))
  await run.each('low bids with no stop', () => lowWithoutStop(run))
  if (guard) out.guard = guard.report()
  await tellPeople(out.findings, now)
  return out
}

/** The remembered bids under this campaign's stop (what a person would give back). */
async function lowBidsOf(campaignId: string): Promise<number> {
  const where = { suppressedFromBidCents: { not: null }, ...STILL_THERE }
  return (await prisma.adGroup.count({ where: { campaignId, bidsSuppressedAt: null, ...where } })) + (await prisma.adTarget.count({ where: { adGroup: { campaignId, bidsSuppressedAt: null }, ...where } }))
}

/** A stop of the whole campaign in force: a bid above it comes down. */
async function lowerUnderStop(run: Run, c: CampaignRow, second: boolean): Promise<void> {
  if (!lowersHere(c)) return
  const markFloor = normaliseFloorCents(c.bidsSuppressedFloorCents)
  const floor = second ? await lowestStopFloor(c.id, markFloor) : markFloor
  const opts = { actor: LOW_BID_WATCH_ACTOR, floorCents: markFloor, onlyLower: true, allowSbSd: !!c.bidsSuppressedBy?.startsWith('user:'), reason: `low-bid watch: above the stop ${floorOwnerWords(c.bidsSuppressedBy)} set → lowered` }
  await run.step({
    campaignId: c.id, name: c.name, market: c.marketplace, outcome: 'lowered', kind: 'floor', why: `the campaign is stopped at ${euros(floor)} by ${floorOwnerWords(c.bidsSuppressedBy)}, and these bids are above it`, actor: LOW_BID_WATCH_ACTOR,
    count: (out) => refloorCampaignBids(c.id, { ...opts, dryRun: true, out }), write: (limit, out) => refloorCampaignBids(c.id, { ...opts, limit, out }),
  })
}

/** An ad group stopped as a whole on its own (a product over its cap, a stock floor): the same, inside it. */
async function ownStops(run: Run): Promise<void> {
  const groups = await prisma.adGroup.findMany({
    where: { bidsSuppressedAt: { not: null }, ...STILL_THERE, campaign: { status: 'ENABLED', bidsSuppressedAt: null } },
    select: { id: true, name: true, bidsSuppressedAt: true, bidsSuppressedBy: true, bidsSuppressedFloorCents: true, campaign: { select: CAMPAIGN } },
  })
  const owned = await brainOwnedCampaignIds([...new Set(groups.map((g) => g.campaign.id))])
  const off = await enginesOff(groups.map((g) => g.bidsSuppressedBy))
  for (const g of groups) {
    if (owned.has(g.campaign.id) || !olderThan(g.bidsSuppressedAt!, SETTLE_MS, run.now)) continue
    await run.each(g.name, async () => {
      const at = { id: g.campaign.id, name: `${g.campaign.name} / ${g.name}` }
      const sleeps = off(g.bidsSuppressedBy)
      if (sleeps) run.tell(at, `${floorOwnerWords(g.bidsSuppressedBy)} stopped this ad group ${sinceWords(g.bidsSuppressedAt!)}, and ${sleeps}`, await prisma.adTarget.count({ where: { adGroupId: g.id, suppressedFromBidCents: { not: null }, ...STILL_THERE } }))
      const opts = { actor: LOW_BID_WATCH_ACTOR, reason: `low-bid watch: above the stop ${floorOwnerWords(g.bidsSuppressedBy)} set on this ad group → lowered` }
      await run.step({
        campaignId: at.id, name: at.name, market: g.campaign.marketplace, outcome: 'lowered', kind: 'floor', why: `the ad group is stopped at ${euros(normaliseFloorCents(g.bidsSuppressedFloorCents))} by ${floorOwnerWords(g.bidsSuppressedBy)}, and these bids are above it`, actor: LOW_BID_WATCH_ACTOR,
        count: () => finishAdGroupStop(g.id, { ...opts, dryRun: true }), write: (limit, out) => finishAdGroupStop(g.id, { ...opts, limit, out }),
      })
    })
  }
}

// ── Whose stop is it, and is it still wanted? ────────────────────────────────────────────────────────────────────────

/** How the stock guard writes its reason (ads-retail-readiness.service.ts): it stops as a rule, an engine or a person's approval. */
const STOCK_REASON = 'Retail-readiness guard'

/** Was this stop set because the products could not be sold? Its engine's name says so, else the reason on its bids. */
async function isStockStop(campaignId: string, by: string | null, at: Date): Promise<boolean> {
  if (by?.startsWith('automation:retail-guard')) return true
  if (!by) return false
  // Kept beside another stop first (a STOP hold): it moved no bid, so its reason is on the hold.
  if (await prisma.bidHold.findFirst({ where: { campaignId, targetId: null, kind: STOP_HOLD_KIND, by, createdAt: at, reason: { startsWith: STOCK_REASON } }, select: { id: true } })) return true
  const around = { gte: new Date(at.getTime() - 30 * 60_000), lte: new Date(at.getTime() + 30 * 60_000) }
  return !!(await prisma.campaignBidHistory.findFirst({ where: { campaignId, changedBy: by, changedAt: around, reason: { startsWith: STOCK_REASON } }, select: { id: true } }))
}

/** The products sell again: every one that was the reason is known, and the guard would not stop the campaign now. */
async function sellsAgain(campaignId: string): Promise<boolean> {
  const { analyzeRetailReadiness } = await import('./ads-retail-readiness.service.js')
  const c = (await analyzeRetailReadiness({ campaignId })).campaigns[0]
  return !!c && c.products > 0 && c.verdict !== 'pause'
}

/** Why nobody holds this stop any more, in words; null while its owner does (or cannot be asked). */
async function letGo(c: CampaignRow, now: Date): Promise<string | null> {
  const by = c.bidsSuppressedBy
  if (isRankOwnedFloor(by)) return null // the hourly plans' own: sleepingOwners
  if (await isStockStop(c.id, by, c.bidsSuppressedAt!)) {
    if (now.getTime() - c.bidsSuppressedAt!.getTime() < STOCK_STOP_MIN_AGE_MS) return null
    return (await sellsAgain(c.id)) ? 'it was stopped because its products could not be sold, and they sell again' : null
  }
  if (!by!.startsWith('automation:') || engineForActor(by)) return null // a person's, or an engine that looks after its own
  const id = ruleIdOf(by!)
  const rule = await prisma.automationRule.findUnique({ where: { id }, select: { enabled: true, actions: true } })
  // Only a rule's id says "deleted" by being absent; any other unknown name stays as it is.
  if (!rule && !RULE_ID.test(id)) return null
  return ruleLetGo(rule, c.id, now)
}

/**
 * Stops that stay because their owner does not run, in words; null for every other. While a plan or schedule holds a campaign
 * its next run gives the bids back; one no plan holds any more is a leftover, and on a live campaign a person gives it back
 * (rank-release.service.ts, the Owner's rule). Any engine that is switched off leaves its stops as they are (enginesOff).
 */
async function sleepingOwners(campaigns: readonly CampaignRow[]): Promise<(c: CampaignRow) => string | null> {
  const off = await enginesOff(campaigns.map((c) => c.bidsSuppressedBy))
  const rank = campaigns.some((c) => isRankOwnedFloor(c.bidsSuppressedBy) && serves(c)) ? await rankHeldNow() : null
  return (c) => {
    const by = c.bidsSuppressedBy, since = sinceWords(c.bidsSuppressedAt!)
    if (isRankOwnedFloor(by) && rank && !rank.unknown && !rank.held.has(c.id)) return `an hourly plan lowered its bids ${since} and no plan or schedule holds it any more: give its bids back on the Hourly Bids page`
    const why = off(by)
    return why ? `${floorOwnerWords(by)} lowered its bids ${since}, and ${why}` : null
  }
}

/** For each owner of a stop: why it cannot give the bids back now (its engine is switched off, or nobody knows it); else null. */
async function enginesOff(owners: ReadonlyArray<string | null>): Promise<(by: string | null) => string | null> {
  const off = new Map<EngineKey, string>()
  for (const key of new Set(owners.flatMap((by) => { const e = isRankOwnedFloor(by) ? engineForActor(by) ?? 'rank-defend' : engineForActor(by); return e ? [e] : [] }))) {
    const why = await engineOff(key)
    if (why) off.set(key, `${why}: they stay low until it is on again, or a person gives them back`)
  }
  const rules = [...new Set(owners.flatMap((by) => (by && by.startsWith('automation:') && !engineForActor(by) && !isRankOwnedFloor(by) && by !== 'automation:retail-guard' ? [ruleIdOf(by)] : [])))]
  const known = new Set(rules.length ? (await prisma.automationRule.findMany({ where: { id: { in: rules } }, select: { id: true } })).map((r) => r.id) : [])
  return (by) => {
    if (isRankOwnedFloor(by)) return off.get(engineForActor(by) ?? 'rank-defend') ?? null
    const engine = engineForActor(by)
    if (engine) return off.get(engine) ?? null
    if (!by!.startsWith('automation:') || by === 'automation:retail-guard' || known.has(ruleIdOf(by!)) || RULE_ID.test(ruleIdOf(by!))) return null
    return `nothing in Nexus runs under that name (${by}) any more: a person gives them back`
  }
}
const RULE_ID = /^(c[a-z0-9]{20,}|[0-9a-f-]{36})$/
const ruleIdOf = (by: string) => by.slice('automation:'.length).replace(/^rule-/, '')

/** Why this engine does not give its stops back now: its server flag, or this business's switch. Null: it runs, or has no switch. */
async function engineOff(key: EngineKey): Promise<string | null> {
  if (key === 'rank-defend') {
    if (process.env.NEXUS_ENABLE_RANK_DEFEND !== '1') return 'the hourly bid plans do not run on this server'
    const why = await releaseWaitWhy('rank-defend')
    return why && !/^ads automation is stopped/.test(why) ? why : null
  }
  if (key === 'budget-enforce') {
    const { budgetEnforceGate } = await import('./ads-budget-enforce.service.js')
    const gate = await budgetEnforceGate()
    return gate.mode === 'AUTO' ? null : gate.mode === 'OFF' ? 'budget enforcement is switched off' : 'budget enforcement only watches, and changes nothing'
  }
  if (key === 'bid-brain') return 'the bid brain does not run this campaign any more'
  const { ENGINE_KEYS, engineEnv, engineMode } = await import('../automation/engine-switch.service.js')
  const own = ENGINE_KEYS.find((k) => k === key)
  if (!own) return null
  return (await engineMode(own, (await engineEnv(own)).ceiling)).mode === 'AUTO' ? null : `${engineLabel(key)} is switched off`
}

// ── Low bids with no stop above them ─────────────────────────────────────────────────────────────────────────────────

/** A second stop left without the campaign's mark (cut off between the two): it takes the mark; its bids come down at the next look. */
async function unmarkedHolds(run: Run): Promise<void> {
  const holds = await prisma.bidHold.findMany({ where: { targetId: null, kind: STOP_HOLD_KIND, endedAt: null }, select: { campaignId: true, by: true } })
  const ids = [...new Set(holds.map((h) => h.campaignId))]
  if (!ids.length) return
  const bare = await prisma.campaign.findMany({ where: { id: { in: ids }, bidsSuppressedAt: null, status: 'ENABLED' }, select: { id: true, name: true, marketplace: true } })
  const owned = await brainOwnedCampaignIds(bare.map((c) => c.id))
  for (const c of bare) {
    if (owned.has(c.id)) continue
    const why = `${holds.filter((h) => h.campaignId === c.id).map((h) => floorOwnerWords(h.by)).join(' and ')} stopped the campaign beside another stop, and it lost its mark when that one ended`
    const done = !!run.guard && (await handMarkToStopHold(c.id, LOW_BID_WATCH_ACTOR))
    run.findings.push({ campaignId: c.id, name: c.name, outcome: 'mark-repaired', why, bids: 0, writes: 0, ...(done ? {} : { waits: ONLY_TELLS }) })
  }
}

type LowRow = LoneBid & { adGroupId: string; label: string }
/** The write that made a bid low, and whether the last write asked for the old bid again. */
interface Lowering { actor: string; at: Date; cents: number; askedBack: boolean; /** Who asked for more last. */ askedBy: string | null }

/** Everything a campaign stop lowers goes low within this of its first bid. */
const TOGETHER_MS = 15 * MINUTE

/**
 * Bids that are low and remembered while neither their campaign nor their ad group is stopped or being lifted. What the
 * writes say decides, never the low bid itself: ONE keyword the brain had stopped once made this mark a whole campaign, and
 * eleven healthy bids went to 2¢.
 *   the stop lost its mark   the campaign's bids went low together: one writer, one bid, within minutes, more of them than
 *                            are still above it, and not the bid brain (it stops keyword by keyword). The mark goes back.
 *   anything less            each bid for itself (aloneOrTold).
 * A bid nobody lowered (a build that waits for its start is born low) is not looked at.
 */
async function lowRows(): Promise<Map<string, LowRow[]>> {
  const free = { bidsSuppressedAt: null, bidsGiveBackAt: null, campaign: { bidsSuppressedAt: null, bidsGiveBackAt: null, status: 'ENABLED' as const } }
  const low = new Map<string, LowRow[]>()
  const add = (campaignId: string, r: LowRow) => { if (isHeldLow({ bidCents: r.bid, suppressedFromBidCents: r.remembered })) low.set(campaignId, [...(low.get(campaignId) ?? []), r]) }
  for (const g of await prisma.adGroup.findMany({ where: { suppressedFromBidCents: { not: null }, ...STILL_THERE, ...free }, select: { id: true, name: true, campaignId: true, defaultBidCents: true, suppressedFromBidCents: true } })) {
    add(g.campaignId, { entity: 'AD_GROUP', id: g.id, adGroupId: g.id, bid: g.defaultBidCents, remembered: g.suppressedFromBidCents!, label: `the default bid of ${g.name}` })
  }
  for (const t of await prisma.adTarget.findMany({ where: { suppressedFromBidCents: { not: null }, isNegative: false, ...STILL_THERE, adGroup: { ...STILL_THERE, ...free } }, select: { id: true, adGroupId: true, expressionValue: true, bidCents: true, suppressedFromBidCents: true, adGroup: { select: { campaignId: true } } } })) {
    add(t.adGroup.campaignId, { entity: 'AD_TARGET', id: t.id, adGroupId: t.adGroupId, bid: t.bidCents, remembered: t.suppressedFromBidCents!, label: t.expressionValue })
  }
  return low
}
async function lowWithoutStop(run: Run): Promise<void> {
  const low = await lowRows(), owned = await brainOwnedCampaignIds([...low.keys()])
  const stopped = owned.size ? await (await import('./brain/kill-switch.js')).campaignKills([...owned], ['bids']) : new Map<string, { bids?: { at: string } }>()
  for (const [campaignId, rows] of low) {
    const stop = stopped.get(campaignId)?.bids
    if (owned.has(campaignId) && !stop) continue
    await run.each(campaignId, async () => {
      const c = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { id: true, name: true, marketplace: true, dailyBudgetCurrency: true, type: true, adProduct: true } })
      if (!c) return
      const lowered = await loweringsOf(rows)
      if (stop) return lowUnderStoppedBrain(run, c, rows, lowered, new Date(stop.at))
      const whole = await wholeCampaignStop(campaignId, rows, lowered)
      if (whole) {
        if (!olderThan(whole.at, SETTLE_MS, run.now)) return
        const restored = await restoredByPerson(campaignId, whole.at)
        if (restored) {
          run.tell(c, `${floorOwnerWords(whole.actor)} lowered these bids together ${sinceWords(whole.at)}, and a person gave the campaign's bids back ${sinceWords(restored)}: stop the campaign again, or give these bids back too`, whole.bids)
          return
        }
        const done = !!run.guard && (await markStopAgain(campaignId, { by: whole.actor, floorCents: whole.cents, since: whole.at }))
        run.findings.push({ campaignId, name: c.name, outcome: 'mark-repaired', bids: whole.bids, writes: 0, why: `${floorOwnerWords(whole.actor)} lowered the campaign's bids together ${sinceWords(whole.at)}, and the campaign does not say that it is stopped`, ...(done ? {} : { waits: run.guard ? 'the campaign changed meanwhile' : ONLY_TELLS }) })
        return
      }
      await aloneOrTold(run, c, rows, lowered)
    })
  }
}

/**
 * When a person last gave bids of this campaign back: after the bids went low, or in the hour before (their Restore and a
 * stop's last writes can cross). A mark put back would undo that, so then nobody but a person decides. Null: nobody did.
 */
async function restoredByPerson(campaignId: string, lowSince: Date): Promise<Date | null> {
  const [groups, targets] = await Promise.all([prisma.adGroup.findMany({ where: { campaignId }, select: { id: true } }), prisma.adTarget.findMany({ where: { adGroup: { campaignId }, isNegative: false }, select: { id: true } })])
  const last = await prisma.advertisingActionLog.findFirst({
    where: { entityId: { in: [...groups, ...targets].map((x) => x.id) }, userId: { startsWith: 'user:' }, createdAt: { gte: new Date(lowSince.getTime() - 60 * MINUTE) }, payloadAfter: { path: ['gaveBack'], equals: true } },
    orderBy: { createdAt: 'desc' }, select: { createdAt: true },
  })
  return last?.createdAt ?? null
}

/** For each bid: the write that set it as low as it is, and whether anything asked for the old bid since. None: nobody lowered it. */
async function loweringsOf(rows: readonly LowRow[]): Promise<Map<string, Lowering>> {
  const out = new Map<string, Lowering>()
  for (const entityType of ['AD_GROUP', 'AD_TARGET'] as const) {
    const of = rows.filter((r) => r.entity === entityType)
    if (!of.length) continue
    // The newest line that set the bid as it is now, and whether one after it asked for more: found in the database, a low bid may have years of lines.
    const found = await prisma.$queryRawUnsafe<Array<{ id: string; actor: string; at: Date; askedBy: string | null }>>(`
      SELECT r.id, l.actor, l."createdAt" AS at, (SELECT n.actor FROM "AdMutation" n WHERE n."entityType" = $1 AND n."entityId" = r.id AND n.field = $4 AND n.state <> 'SUPERSEDED' AND n."createdAt" > l."createdAt"
                                                           AND CASE WHEN n."intendedValue" ~ '^[0-9]+(\\.[0-9]+)?$' THEN n."intendedValue"::numeric > r.bid ELSE false END
                                                         ORDER BY n."createdAt" DESC LIMIT 1) AS "askedBy"
        FROM unnest($2::text[], $3::int[]) AS r(id, bid)
        JOIN LATERAL (SELECT m.actor, m."createdAt" FROM "AdMutation" m WHERE m."entityType" = $1 AND m."entityId" = r.id AND m.field = $4 AND m.state NOT IN ('SUPERSEDED', 'CANCELLED') AND m."intendedValue" = r.bid::text
                       ORDER BY m."createdAt" DESC LIMIT 1) l ON true`, entityType, of.map((r) => r.id), of.map((r) => r.bid), entityType === 'AD_GROUP' ? 'defaultBid' : 'bid')
    const bids = new Map(of.map((r) => [r.id, r.bid]))
    for (const l of found) out.set(l.id, { actor: l.actor, at: l.at, cents: bids.get(l.id)!, askedBack: l.askedBy != null, askedBy: l.askedBy })
  }
  return out
}

/** The stop these low bids are what is left of, when their writes prove that it was the whole campaign's; else null. */
async function wholeCampaignStop(campaignId: string, rows: readonly LowRow[], lowered: ReadonlyMap<string, Lowering>): Promise<(Lowering & { bids: number }) | null> {
  const known = rows.flatMap((r) => { const l = lowered.get(r.id); return l && !l.askedBack && engineForActor(l.actor) !== 'bid-brain' && !l.actor.startsWith('automation:ads-brain') ? [l] : [] }).sort((a, b) => a.at.getTime() - b.at.getTime())
  const first = known[0]
  if (!first) return null
  const together = known.filter((l) => l.actor === first.actor && l.cents === first.cents && l.at.getTime() - first.at.getTime() <= TOGETHER_MS)
  if (together.length < 2 || together.length < known.length || known.length < rows.length) return null
  const above = (await prisma.adGroup.count({ where: { campaignId, bidsSuppressedAt: null, defaultBidCents: { gt: first.cents }, ...STILL_THERE } }))
    + (await prisma.adTarget.count({ where: { adGroup: { campaignId, bidsSuppressedAt: null }, isNegative: false, bidCents: { gt: first.cents }, ...STILL_THERE } }))
  return together.length > above ? { ...first, bids: together.length } : null
}

/**
 * One low bid (or a few) in a campaign that is not stopped. Given back alone when its writer let go of it: its stop was
 * lifted and only this bid did not come back, or the rule or engine that lowered it says that its stop is over. Told when
 * that is not sure, and when Amazon refuses the old bid for good.
 */
async function aloneOrTold(run: Run, c: { id: string; name: string; marketplace: string | null; dailyBudgetCurrency: string | null }, rows: readonly LowRow[], lowered: ReadonlyMap<string, Lowering>): Promise<void> {
  const refused = new Map((await refusedBids(rows.map((r) => ({ entity: r.entity, id: r.id, name: r.label, bidCents: r.bid, wantCents: r.remembered })), run.now)).map((r) => [r.id, r.why]))
  const back = new Map<string, LowRow[]>(), told = new Map<string, LowRow[]>()
  const put = (into: Map<string, LowRow[]>, why: string, r: LowRow) => into.set(why, [...(into.get(why) ?? []), r])
  for (const r of rows) {
    const l = lowered.get(r.id)
    if (!l || !olderThan(l.at, ALONE_MIN_AGE_MS, run.now)) continue
    const no = refused.get(r.id)
    if (!no && brainAskedBack(l)) continue // the finishing asks for it (brainsWaysBack)
    if (no) { put(told, `Amazon refuses its old bid: ${amazonSays(no)}`, r); continue }
    const over = await writerLetGo(l, c.id, run.now)
    if ('over' in over) put(back, over.over, r)
    else put(told, over.unsure, r)
  }
  for (const [why, list] of told) run.tell(c, `${named(list, c.dailyBudgetCurrency)}: ${why}`, list.length)
  for (const [why, list] of back) {
    const opts = { actor: LOW_BID_WATCH_ACTOR, reason: `low-bid watch: ${why} → given back alone` }
    await run.step({
      campaignId: c.id, name: c.name, market: c.marketplace, outcome: 'given-back-alone', kind: 'restore', why: `${named(list, c.dailyBudgetCurrency)}: ${why}`, actor: LOW_BID_WATCH_ACTOR,
      count: (out) => giveBackAlone(c.id, list, { ...opts, dryRun: true, out }), write: (limit, out) => giveBackAlone(c.id, list, { ...opts, limit, out }),
    })
  }
}

/** A person stopped the Brain with its switch: it still gives back what it had lowered, when the reason is over. Until then nobody else looks at these bids, so they are told. */
async function lowUnderStoppedBrain(run: Run, c: { id: string; name: string; dailyBudgetCurrency: string | null }, rows: readonly LowRow[], lowered: ReadonlyMap<string, Lowering>, since: Date): Promise<void> {
  const mine = rows.filter((r) => { const l = lowered.get(r.id); return l && olderThan(l.at, ALONE_MIN_AGE_MS, run.now) }), asked = mine.filter((r) => lowered.get(r.id)!.askedBack), waits = mine.filter((r) => !asked.includes(r))
  const by = `The Brain is stopped there since ${sinceWords(since)}`, who = (l: Lowering) => (isBidBrain(l.actor) ? 'the Brain' : floorOwnerWords(l.actor)), them = (n: number, one: string, many: string) => (n === 1 ? one : many)
  if (asked.length) run.tell(c, `${named(asked, c.dailyBudgetCurrency)}: the old ${them(asked.length, 'bid was', 'bids were')} asked back and did not arrive. ${by}, but it asks again every quarter of an hour`, asked.length)
  if (waits.length) run.tell(c, `${named(waits, c.dailyBudgetCurrency)}: lowered by ${who(lowered.get(waits[0]!.id)!)}. ${by}: ${them(waits.length, 'the old bid comes', 'the old bids come')} back when the reason for the low ${them(waits.length, 'bid', 'bids')} is over. You can set ${them(waits.length, 'it', 'them')} yourself on the page Bids${waits.some((r) => r.entity === 'AD_GROUP') ? ', and the default bid of an ad group in the Ad Manager' : ''}`, waits.length)
}
/** The first three of these bids by name, with the bid now and the one from before. */
const named = (list: readonly LowRow[], currency: string | null) => list.slice(0, 3).map((r) => `"${r.label}" (${cash(r.bid, currency)}, before ${cash(r.remembered, currency)})`).join(', ') + (list.length > 3 ? ` and ${list.length - 3} more` : '')

/** Is the stop this bid was lowered by over? `over`: why it is; `unsure`: why a person decides. */
async function writerLetGo(l: Lowering, campaignId: string, now: Date): Promise<{ over: string } | { unsure: string }> {
  if (l.askedBack) return { over: `${floorOwnerWords(l.actor)} lowered it ${sinceWords(l.at)}; its old bid was asked back since and did not arrive` }
  const by = `${floorOwnerWords(l.actor)} lowered it ${sinceWords(l.at)}`
  if (l.actor.startsWith('user:')) return { unsure: `${by}, and the campaign is not stopped: set its bid on the Bid page` }
  const engine = engineForActor(l.actor)
  if (engine === 'bid-brain' || l.actor.startsWith('automation:ads-brain')) return { unsure: `${by} and does not run the campaign any more: set its bid on the Bid page, or leave it low` }
  // The Owner's rule for the hourly plans' leftovers on a live campaign: a person gives them back.
  if (isRankOwnedFloor(l.actor)) return { unsure: `${by}, and the campaign is not stopped any more: set its bid on the Bid page` }
  if (engine) return { over: `${by}, and does not stop the campaign any more` }
  if (await isStockStop(campaignId, l.actor, l.at)) return (await sellsAgain(campaignId)) ? { over: 'it was lowered because the products could not be sold, and they sell again' } : { unsure: `${by} because the products could not be sold` }
  const id = ruleIdOf(l.actor)
  const rule = await prisma.automationRule.findUnique({ where: { id }, select: { enabled: true, actions: true } })
  const why = rule || RULE_ID.test(id) ? ruleLetGo(rule, campaignId, now) : null
  return why ? { over: why } : { unsure: `${by}, and the campaign is not stopped` }
}

// ── Telling ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const euros = (cents: number) => cash(cents, 'EUR')
const cash = (cents: number, currency: string | null) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency ?? 'EUR' }).format(cents / 100)
/** Amazon's reason out of its raw answer: the message it carries, else the answer itself, short. */
const amazonSays = (error: string): string => (/"message"\s*:\s*"([^"]+)"/.exec(error)?.[1] ?? error.replace(/^amazon_rejected:\s*/, '')).slice(0, 160)
const listed = (f: readonly WatchFinding[]) => f.slice(0, 10).map((x) => `${x.name}: ${x.bids ? `${plural(x.bids, 'bid')} — ` : ''}${x.why}${x.waits ? ` (waits: ${x.waits})` : ''}`).join('\n') + (f.length > 10 ? `\nand ${f.length - 10} more` : '')
/** The list of the bids that are low now: there a person sees each one, why it is low, and can set it. */
const LOW_LIST = '/marketing/ads/rules-automation/bid?view=keywords&show=low'
const notice = async (type: string, severity: 'info' | 'warn', title: string, body: string, campaignIds: readonly string[], more: Record<string, unknown> = {}, href = '/marketing/ads/rules-automation/control-room') => {
  const { notifyAutomation } = await import('./ads-automation-notify.service.js')
  await notifyAutomation({ type, severity, title, body, href, meta: { campaignIds: [...new Set(campaignIds)].slice(0, 50), ...more } }).catch(() => 0)
}

/**
 * A lift still open after an hour is told once, whatever this run wrote: how many of its bids are back, how many are not, and
 * why not when something refuses them. "Once" is a notice that names the lift (`meta.lifts`). Returns the campaigns told now.
 */
async function tellOpenLifts(findings: readonly WatchFinding[], now: Date): Promise<Set<string>> {
  const open = { bidsSuppressedAt: null, bidsGiveBackAt: { lt: new Date(now.getTime() - TELL_OPEN_AFTER_MS) } }
  const campaigns = await prisma.campaign.findMany({ where: { ...open, status: { not: 'ARCHIVED' } }, select: { id: true, name: true, bidsGiveBackAt: true, bidsGiveBackBy: true }, orderBy: { bidsGiveBackAt: 'asc' } })
  const groups = await prisma.adGroup.findMany({ where: { ...open, ...STILL_THERE, campaign: { status: { not: 'ARCHIVED' }, bidsSuppressedAt: null, bidsGiveBackAt: null } }, select: { id: true, name: true, bidsGiveBackAt: true, bidsGiveBackBy: true, campaign: { select: { id: true, name: true } } }, orderBy: { bidsGiveBackAt: 'asc' } })
  const lifts = [
    ...campaigns.map((c) => ({ id: c.id, campaignId: c.id, name: c.name, at: c.bidsGiveBackAt!, by: c.bidsGiveBackBy, groups: { campaignId: c.id, bidsSuppressedAt: null } })),
    ...groups.map((g) => ({ id: g.id, campaignId: g.campaign.id, name: `${g.campaign.name} / ${g.name}`, at: g.bidsGiveBackAt!, by: g.bidsGiveBackBy, groups: { id: g.id } })),
  ]
  const lines: string[] = [], keys: string[] = [], told = new Set<string>()
  for (const l of lifts) {
    const key = `${l.id}@${l.at.toISOString()}`
    if (await prisma.notification.findFirst({ where: { type: OPEN_LIFT, createdAt: { gte: l.at }, meta: { path: ['lifts'], array_contains: [key] } }, select: { id: true } })) continue
    const all = { ...l.groups, ...STILL_THERE }, held = { suppressedFromBidCents: { not: null } }
    const count = async (where: object) => (await prisma.adGroup.count({ where: { ...all, ...where } })) + (await prisma.adTarget.count({ where: { adGroup: all, isNegative: false, ...STILL_THERE, ...where } }))
    const left = await count(held)
    if (!left) continue // the last one landed a moment ago
    const waits = findings.find((f) => f.name === l.name && f.waits)?.waits
    lines.push(`${l.name}: ${(await count({})) - left} bids are back, ${left} are not yet; ${liftedWords(l.at, l.by)}${waits ? ` (${waits})` : ''}`)
    keys.push(key); told.add(l.campaignId)
  }
  if (lines.length) await notice(OPEN_LIFT, 'warn', `Old bids are not all back yet on ${plural(told.size, 'campaign')}`, `${lines.slice(0, 10).join('\n')}${lines.length > 10 ? `\nand ${lines.length - 10} more` : ''}\nThey are asked for again every quarter of an hour. You are told here if Amazon refuses one for good.`, [...told], { lifts: keys })
  return told
}
const OPEN_LIFT = 'ads_low_bids_open'

/** One notice for what a person decides or should know. The notice service drops a repeat of the same text for six hours. */
async function tellPeople(findings: readonly WatchFinding[], now: Date): Promise<void> {
  const waitsLong = async (f: WatchFinding): Promise<boolean> => {
    if (f.outcome !== 'asked-again') return true
    const c = await prisma.campaign.findUnique({ where: { id: f.campaignId }, select: { bidsGiveBackAt: true } })
    return !c?.bidsGiveBackAt || now.getTime() - c.bidsGiveBackAt.getTime() >= TELL_OPEN_AFTER_MS
  }
  const stuck: WatchFinding[] = []
  for (const f of findings) if ((f.outcome === 'told' || (f.waits && f.writes === 0)) && f.outcome !== 'lowered' && (await waitsLong(f))) stuck.push(f)
  const above = findings.filter((f) => f.outcome === 'lowered' && f.writes === 0 && f.waits)
  const back = findings.filter((f) => f.outcome.startsWith('given-back') && f.writes > 0)
  const send = (type: string, severity: 'info' | 'warn', title: string, list: readonly WatchFinding[], href?: string) => notice(type, severity, title, listed(list), list.map((f) => f.campaignId), {}, href)
  if (stuck.length) await send('ads_low_bids_stuck', 'warn', `${plural(new Set(stuck.map((f) => f.campaignId)).size, 'campaign')} with bids still low`, stuck, LOW_LIST)
  if (above.length) await send('ads_low_bids_not_low', 'warn', `${plural(new Set(above.map((f) => f.campaignId)).size, 'stopped campaign')} with bids above the stop`, above)
  if (back.length) await send('ads_low_bids_back', 'info', `Bids given back on ${plural(new Set(back.map((f) => f.campaignId)).size, 'campaign')}`, back)
}

/** The run in one line, for the job log. */
export function lowBidWatchLine(r: LowBidWatchResult, finish?: FinishResult): string {
  const stillLeft = finish?.findings.filter((f) => f.waits).length ?? 0
  const again = finish ? `asked-again=${finish.findings.reduce((s, f) => s + f.writes, 0)}${stillLeft ? ` not-all-back=${stillLeft}` : ''}${finish.refused.length ? ` refused-by-amazon=${finish.refused.length}` : ''} ` : ''
  if (r.mode === 'off') return `${again}watch off (NEXUS_ADS_LOW_BID_WATCH)`
  const n = (...o: WatchOutcome[]) => r.findings.filter((f) => o.includes(f.outcome)).length
  const writes = r.findings.reduce((s, f) => s + f.writes, 0)
  const waiting = r.findings.filter((f) => f.waits).length
  return `${again}stops=${r.stops} given-back=${n('given-back', 'given-back-alone')} lowered=${n('lowered')} marks-repaired=${n('mark-repaired')} told=${n('told')} bids=${writes}${waiting ? ` waiting=${waiting}` : ''}${r.mode === 'tell' ? ' (tells only, nothing written)' : ''}${engineGuardNote(r.guard)}`
}
