/**
 * AD.2 — Operator-write entry point for the Trading Desk.
 *
 * Every PATCH on a Campaign / AdGroup / AdTarget flows through here:
 *   1. UPSERT the local row (operator sees the change immediately)
 *   2. Enqueue an OutboundSyncQueue row with syncType=AD_* and
 *      holdUntil = NOW + 5min (gives a grace window to cancel) — or NOW
 *      for a write a person approved, or one a caller sends at once
 *      (holdUntilFor, Owner 2026-10-12)
 *   3. Write a CampaignBidHistory audit row (changedBy = "user:<id>"
 *      or "automation:<ruleId>")
 *   4. Add a BullMQ job to adsSyncQueue keyed by the OutboundSyncQueue
 *      row id — the AD.2 worker (ads-sync.worker.ts) consumes it
 *
 * Sandbox-safe: the worker's call to ads-api-client.update* short-
 * circuits in sandbox mode. So even with NEXUS_AMAZON_ADS_MODE unset,
 * an operator can PATCH a campaign, see the OutboundSyncQueue row,
 * undo within 5 min, and see the audit trail — all without touching
 * Amazon.
 *
 * If BullMQ is unavailable (Redis down / not configured in dev), the
 * mutation still succeeds. The OutboundSyncQueue row sits PENDING and
 * the node-cron fallback (existing) drains it on its next tick.
 */

import type { Prisma } from '@prisma/client'
import { createOutboundRow } from '../outbound-rows.js'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { adsSyncJobId } from '../../lib/job-id.js'
import { isContradictoryOrphan } from '../ads-core/amazon-entity-gone.js'
import {
  IN_FLIGHT_STATES, isBelievablyPending, isBlockingWrite, isTerminal, stateForQueueStatus, type AdSyncType,
} from '../ads-core/ad-mutation-state.js'
import { packEvidence, type AdWriteEvidence } from './ads-evidence.js'
import { budgetToTheCent, comparable, sameToTheCent } from './same-value.js'
import { SPONSORED_BRANDS, SPONSORED_DISPLAY, SPONSORED_PRODUCTS, adProductOf, adWriteRefusal, type AdProductSource, type AdWrite } from '@nexus/shared/ads-ad-product'
import { bidCostType, marketLimitsOf, marketLimitsRefusal } from '@nexus/shared/ads-market-limits'
import { normalizeMarketplaceCode } from '../../utils/marketplace-code.js'
import { BRAIN_STATE_ACTOR, checkAdsWriteGate, entityBoundsDenial, logGateDeny, ownLimitsSentence, sentPastSentence, type EntityBoundsCampaign, type OwnLimit, type OwnLimitKind } from './ads-write-gate.js'
import { brainLiveCeiling, brainOwnedCampaignIds } from './bid-brain/live.js'
import { isLimitPause, limitPausePatchRefusal } from './limit-pause.js'
import { STOP_IS_ON_WORDS, endsBrainFloor, isHeldLow, normalBidCents, type StopMark } from './normal-bid.js'
import { queuedWriteLever } from './ads-authority-pins.js'
import { JOB_AFTER_HOLD_MS, PERSON_STOP_WINDOW_MS, type StopWindow } from './stop-window.js'
import { inPress, personsWindow, type Press, type Yes } from './person-window.js'
import { mustBe } from './yes-shown.js'
import { CARD_GONE, CardGone, stillMine } from './yes-taken.js'
import { PressStopped, stillOpen, stopWords } from './press-record.js'
import { NO_LIMITS, bidLimitsFor, limitSources, strategyWords, stepClamp, type StrategyBidLimits, type WriteSources } from './ads-strategy/bids.js'
import { isPersonApprovedRun } from '../agents/tool-types.js'
import type { LowBidWrite } from './low-bid-memory.js'
import { stopBidNote } from './stop-writes-count.js'
import { HOLD_ACTIONS, HOLD_SELECT, NO_HOLD, actorNames, holdActive, holdData, holderWords, holdOf, keptPausedRefusal, logKeptPausedRefusal, recordHoldChange, resolveTurnedOn, type HoldColumns, type KeepPausedAsk } from './waste/hold.js'

// Conservative grace window. Operators have 5 min to cancel before
// the worker actually calls Amazon. Override via env for testing.
const GRACE_PERIOD_MS = Number(process.env.NEXUS_ADS_GRACE_MS ?? 5 * 60 * 1000)

export type AdsActor = `user:${string}` | `automation:${string}`

/**
 * Owner decided 2026-10-12 — a write a PERSON approved goes to Amazon at once. It is the write of a request he approved
 * on the Approvals page, with his code in Claude (confirm-change), or as a step of a change plan he approved: the run
 * is marked his (call-tool.ts `runAsPersonApproved`) and the write is his own (his `user:` actor and manual mark,
 * ads-change-kit.ts `approvedRun`). An engine's or a rule's write inside such a run is not his, so it keeps the window.
 */
export function isPersonApprovedWrite(manual: unknown, actor: string | null | undefined): boolean {
  return isPersonApprovedRun() && isPersonEdit(manual, actor)
}

/**
 * When a queued ad write may leave for Amazon (holdUntil): now when the caller asks to send at once or a person
 * approved it (isPersonApprovedWrite); otherwise after the 5-minute cancel window, exactly as before for every
 * automatic write — rules, engines, hourly bid plans, the brain, auto-bid, a request run by the business's rule, and
 * any write no person approved. The drain sends a due row on its next tick (every minute).
 */
export function holdUntilFor(args: { applyImmediately: boolean; personApproved: boolean }, now: Date = new Date()): Date {
  return args.applyImmediately || args.personApproved ? now : new Date(now.getTime() + GRACE_PERIOD_MS)
}

/** A person asks for the time to stop this: their own change, or a whole act of theirs (person-window.ts). */
export const waitsForPerson = (args: { stopWindow?: StopWindow | null; manual?: boolean; actor?: string | null }): boolean =>
  !isPersonApprovedRun() && (personsWindow()?.act === true || (args.stopWindow === 'person' && isPersonEdit(args.manual, args.actor)))

/**
 * When a write may leave (`holdUntil`) and when its job comes (`jobDelayMs`). The person's 20 seconds (stop-window.ts) are for
 * who asks for them, and only for a person's own click: an engine, a rule, a request that was approved elsewhere, an undo
 * and a stop's or a give-back's own writes get what they got before (holdUntilFor, and the minute sweep sends what goes at
 * once). Of those who ask, a pause and an archive never wait: they are stops.
 * A whole act of a person (person-window.ts: the yes to a rule's question, a transfer, a bulk) asks for all of its writes, in
 * whoever's name they are, also for the ones that went at once before. In a press the lines wait for each other: all of them
 * get the press's late time now and their real one when it closes (`press`).
 */
function leaves(args: Pick<EnqueueArgs, 'applyImmediately' | 'manual' | 'actor' | 'stopWindow' | 'reversal' | 'force' | 'lowBid' | 'fieldChanges'>): { holdUntil: Date; jobDelayMs: number; press?: Press } {
  const now = new Date()
  const press = personsWindow()?.press
  const act = personsWindow()?.act === true
  const own = waitsForPerson(args) && !args.reversal && !args.force && !args.lowBid
  const stops = args.fieldChanges.some((c) => c.field === 'status' && c.newValue != null && c.newValue in LET_GO_STATUSES)
  if (!own) {
    // A person's pause or archive "at once" is one: its job comes now, not with the sweep of the next minute.
    const goesNow = stops && args.applyImmediately && !args.reversal && isPersonEdit(args.manual, args.actor)
    return { holdUntil: holdUntilFor({ applyImmediately: args.applyImmediately, personApproved: isPersonApprovedWrite(args.manual, args.actor) }, now), jobDelayMs: goesNow ? JOB_AFTER_HOLD_MS : GRACE_PERIOD_MS }
  }
  const waitMs = (args.applyImmediately && !act) || stops ? 0 : PERSON_STOP_WINDOW_MS
  if (waitMs && press) return { holdUntil: press.openUntil, jobDelayMs: 0, press }
  return { holdUntil: new Date(now.getTime() + waitMs), jobDelayMs: waitMs + JOB_AFTER_HOLD_MS }
}

/**
 * SYNC.1 — the scheduling engines may never write `Campaign.status`.
 *
 * The no-pause policy says the engine suppresses with a ~2¢ bid floor and leaves the campaign
 * ENABLED, because a real pause resets Amazon's optimisation. Both engines honour that on the way
 * DOWN. Neither honoured it on the way back UP: each carried a block reading
 *
 *     // Resume only if something ELSE left it paused (we never pause).
 *     if (camp.status === 'PAUSED') → patch { status: 'ENABLED' }, applyImmediately
 *
 * "Something ELSE" includes the operator in Seller Central, and the engine cannot tell the two
 * apart. Measured on prod 2026-08-21: the operator paused campaigns on Amazon, the settings sync
 * pulled PAUSED down correctly at 19:20, and at 19:30 rank-defend pushed ENABLED back up on 20 of
 * them (`AD_ENTITY_STATE_UPDATE`, amz=SUCCESS). The next read then saw Amazon agreeing with us and
 * closed the drift row as resolved — the account had converged in the wrong direction, silently.
 *
 * The resume blocks are deleted. This guard is the reason it cannot come back: the engines suppress
 * through bids, so they have no legitimate campaign-state write, and the ban is enforced where every
 * write path already passes rather than by remembering not to re-add four lines.
 *
 * Scope is deliberately the two CRON actors only. It matches the policy's stated exceptions exactly:
 *   · `user:*`                    — a human clicking Pause/Enable does a real status write.
 *   · `automation:<ruleId>`       — an operator-authored rule (`enable_campaign`, `resume_campaign`)
 *                                   is the operator acting through a rule. Its PAUSE is refused by
 *                                   `isAutomatedPause` below (1f).
 *   · `automation:rank-defend-*`  — REFUSED. Nobody asked for this campaign specifically.
 *   · `automation:dayparting-*`   — REFUSED. Same.
 *
 * Only `status` is refused. These actors legitimately write bids, budgets and placement.
 *
 * ── No exemptions (2a, review 3.3) ──────────────────────────────────────────────────────────────
 *
 * `automation:dayparting-disable` / `-delete` were exempt: one-shot resumes when a person switched a schedule off or
 * deleted it, gated on `AdSchedule.lastApplied === 'PAUSED'`. That was no ownership check: since the no-pause rule
 * the dayparting cron records PAUSED for a closed window it only floored bids, so the resume re-enabled campaigns a
 * person had paused. Both now give back the floored bids instead (rank-release.service.ts) and write no status, so
 * every actor with these prefixes is refused here, the literal verbs included.
 */
const ENGINE_CRON_ACTOR_PREFIXES = ['automation:rank-defend-', 'automation:dayparting-'] as const

export function isSchedulingEngineActor(actor: string): boolean {
  return ENGINE_CRON_ACTOR_PREFIXES.some((p) => actor.startsWith(p))
}

/**
 * 1f — no automation pauses a campaign or an ad group (Owner rule; decision S5, 2026-10-04).
 *
 * SYNC.1 above bans only the two cron engines, and it let operator-authored rules through, so a
 * rule carrying `pause_campaign`, `pause_ad_group`, `pause_all_campaigns`, `dayparting_apply` or
 * `liquidate_aged_stock` could still pause on Amazon. A pause resets Amazon's learning; the house
 * mechanism is a bid floor (`ads-bid-suppression.service.ts`). This is the backstop where every
 * campaign and ad-group write passes, so a pause added to a handler next year is refused here too.
 *
 * Refused: `status: 'PAUSED'` on a CAMPAIGN or AD_GROUP from any `automation:*` actor.
 * Not refused: the two named writers below (the brain's stop of several days, the month limit's pause of what very low
 * bids cannot stop); a person (`user:*`) — the Pause button keeps working; a rule's ENABLED; and target
 * level (`pause_target` stays a Bid rule action, capped below AUTO by the graduation ceiling).
 */
export function isAutomatedPause(actor: string, status: string | null | undefined): boolean {
  return status === 'PAUSED' && actor.startsWith('automation:')
}

/**
 * ONE BRAIN AB-12 — the one exception to 1f (Owner D4 = A, 2026-10-08: "the brain may pause a campaign alone for a
 * multi-day stop"): the brain's state writer (BRAIN_STATE_ACTOR) pausing a CAMPAIGN, asking the write gate before anything
 * is written (`askGate`), under the live ceiling. The gate then lets it through only where a product's brain owns the
 * campaign's state lever (ads-write-gate.ts brainStateNotOwnedRefusal), at enqueue and again at dispatch. A short stop
 * stays the stop recipe's low bids; every other automation is still refused by 1f.
 */
export function isBrainStatePause(args: { actor: string; askGate?: boolean }): boolean {
  return args.actor === BRAIN_STATE_ACTOR && args.askGate === true && brainLiveCeiling()
}

/**
 * AB-12 — what the brain's state writer may ask of a campaign: its status only, PAUSED or ENABLED. An archive is only ever
 * its proposal (a person approves archive-ads), and it writes no other field. Null: allowed (or not the brain's writer).
 */
export function brainStatePatchRefusal(actor: string, patch: Record<string, unknown>): string | null {
  if (actor !== BRAIN_STATE_ACTOR) return null
  const fields = Object.entries(patch).filter(([, v]) => v !== undefined).map(([k]) => k)
  if (fields.some((f) => f !== 'status')) return 'brain_state_writes_status_only'
  return patch.status === 'PAUSED' || patch.status === 'ENABLED' ? null : 'brain_state_never_archives'
}

/**
 * 1e (CM-9, CM-10, CM-19) — a person's own edit from a campaign-manager screen.
 *
 * `manual` is set only by the routes a person's click reaches: the campaign-manager PATCH routes, bulk-bid, the two
 * placement routes, the bulk sheet upload, the Undo buttons (rollback.service.ts), the add routes (ads-create.service.ts,
 * via isPersonCreate), the negative add routes (ads-negative-kw.service.ts) and the Budget Manager control plane. It is
 * never derived from the actor string, which is free text (`user:cron-budget-pool` was a machine), and it counts only
 * with a `user:` actor, so an engine that passed it by mistake is still an engine. Such an edit:
 *   · passes the account halt and autonomy OFF at the write gate (`GateContext.manual`; every other check binds);
 *   · may set a bid down to Amazon's own minimum in the market rather than Nexus's 5¢ engine floor;
 *   · is not rewritten by the campaign's `maxBidChangePct` step clamp, which exists so a runaway rule cannot 10× a bid;
 *   · on a bid the no-pause floor holds, becomes the bid the restore puts back (`suppressedFromBidCents`).
 */
export function isPersonEdit(manual: unknown, actor: string | null | undefined): boolean {
  return manual === true && typeof actor === 'string' && actor.startsWith('user:')
}

/**
 * The same test for the create and negative services, which carry a bare person id in `userId` — or an engine's whole
 * actor (`automation:<ruleId>`, the rule handlers and blueprints pass theirs there), which is never a person.
 */
export function isPersonCreate(manual: unknown, userId: string | null | undefined): boolean {
  const u = (userId ?? '').trim()
  return isPersonEdit(manual, u.startsWith('user:') || u.startsWith('automation:') ? u : `user:${u || 'anonymous'}`)
}

/** NP — the lowest bid an ordinary (not forced) engine write may set. Nexus's own floor, not Amazon's. */
const ENGINE_BID_FLOOR_CENTS = 5

/**
 * 1e (CM-19) — Amazon's own minimum Sponsored Products bid in this market, in cents (@nexus/shared/ads-market-limits:
 * €0.02 in IT, DE, FR and ES). Null where Nexus has no checked limits row; the write gate refuses those markets at
 * dispatch, and the 5¢ floor stays there.
 * W4-11 — for a Sponsored Brands or Display campaign, that ad product's minimum for how the campaign pays (`costType`:
 * CPC or vCPM); null when the row has none or the cost type is not held (the gate refuses such a bid).
 */
export function amazonMinBidCents(marketplace: string | null | undefined, campaign?: { adProduct?: string | null; type?: string | null; costType?: string | null } | null): number | null {
  const row = marketLimitsOf(normalizeMarketplaceCode(marketplace, '') || marketplace)
  const product = adProductOf(campaign) ?? SPONSORED_PRODUCTS
  const limits = row?.adProducts[product]
  if (!limits) return null
  if (product === SPONSORED_PRODUCTS) return limits.bid.min
  const pays = bidCostType(campaign?.costType)
  return pays === 'CPC' ? limits.bid.min : pays === 'VCPM' ? (limits.vcpmBid?.min ?? null) : null
}

/** The refusal for a daily budget under Amazon's lowest one of this market and ad product; null when it may be written, or Nexus has no checked limits row. */
function budgetFloorRefusal(cents: number, campaign: { marketplace: string | null; adProduct?: string | null; type?: string | null }): string | null {
  const market = normalizeMarketplaceCode(campaign.marketplace, '') || campaign.marketplace
  const adProduct = adProductOf(campaign) ?? SPONSORED_PRODUCTS
  const min = marketLimitsOf(market)?.adProducts[adProduct]?.dailyBudget.min
  return min != null && cents < min ? marketLimitsRefusal({ market, field: 'dailyBudget', valueMinor: cents, adProduct, costType: null }) : null
}

/**
 * The refusal for a bid under the floor that binds this write; null when it may be written. An engine keeps the 5¢
 * floor (`bid_below_floor_5_cents`, which the routes answer with 400). A person may go down to Amazon's minimum, and
 * below it is told so in Amazon's terms (marketLimitsRefusal) — Amazon would reject that bid anyway. The campaign's
 * own min-bid setting (Campaign.minBidCents, bid policies) is judged after this, by boundsRefused, for both.
 */
function bidFloorRefusal(
  cents: number, person: boolean, marketplace: string | null | undefined, field: 'bid' | 'defaultBid',
  /** W4-11 — the campaign: an SB or SD bid's floor is that ad product's minimum. */
  campaign?: { adProduct?: string | null; type?: string | null; costType?: string | null } | null,
): string | null {
  const amazonMin = person ? amazonMinBidCents(marketplace, campaign) : null
  if (amazonMin == null) return cents < ENGINE_BID_FLOOR_CENTS ? 'bid_below_floor_5_cents' : null
  if (cents >= amazonMin) return null
  const market = normalizeMarketplaceCode(marketplace, '') || marketplace
  return marketLimitsRefusal({ market, field, valueMinor: cents, adProduct: adProductOf(campaign), costType: campaign?.costType ?? null })
    ?? `A bid of ${cents}¢ is below Amazon's minimum of ${amazonMin}¢ in ${market}, so nothing was sent to Amazon.`
}

/**
 * 1e (CM-9) — the no-pause floor remembers each bid it lowered (`suppressedFromBidCents`), and `restoreCampaignBids`
 * writes that memory back. A bid a person sets while the floor holds must survive the restore, so his bid replaces the
 * memory: the restore then puts back HIS bid, and a re-floor never lifts a bid above it (refloorBidCents takes the
 * lower). The update helpers write the memory together with his bid; this covers the one case that writes nothing
 * else — a person confirming the value the floor holds ("keep it at 2¢") is no change on Amazon, but it is his bid.
 */
async function keepPersonBidThroughRestore(
  entity: 'AD_GROUP' | 'AD_TARGET', id: string, person: boolean, bidCents: number | null | undefined, remembered: number | null,
): Promise<void> {
  if (!person || bidCents == null || remembered == null || remembered === bidCents) return
  if (entity === 'AD_GROUP') await prisma.adGroup.update({ where: { id }, data: { suppressedFromBidCents: bidCents } })
  else await prisma.adTarget.update({ where: { id }, data: { suppressedFromBidCents: bidCents } })
}

/** The memories a bid write may save with the bid (normal-bid.ts says what each means). */
export interface BidMemoryToSave { suppressedFromBidCents?: number; baseBidFromCents?: number }

/**
 * A bid set on a row a stop holds low is its NORMAL bid: it goes to the memory and is sent when the stop ends. Sent at
 * once, a person's bid raised one keyword in the middle of a stopped campaign, and a bid worked out in the low hour (2¢ and
 * 20 % is 3¢) reached Amazon and became the bid that came back.
 * Whatever the normal bid is: one no higher than the stop's (2¢ of the person's) was not lowered and nothing was remembered, and a new bid for it went out
 * in the middle of the stop. Only a bid that the stop could not get down (Amazon refused it) may go lower at once.
 * Sponsored Brands and Display: only a bid that is held low. A stop marks such a campaign but mostly does not lower it, and would not bring a new bid out.
 * Only while a stop is in force, and not on a campaign the bid brain runs: there
 * the brain reads the person's bid as its hold. `asNormalBid`: an engine's one-off change that must not be lost (`force` too, when it says so: a campaign that
 * leaves the bid brain has its old bids back).
 */
async function goesToMemory(args: BidWriter, row: { bidCents: number; suppressedFromBidCents: number | null }, want: number | null | undefined, stops: ReadonlyArray<StopMark | null | undefined>, campaign: { id: string; adProduct?: string | null; type?: string | null } | null | undefined): Promise<boolean> {
  if (want == null || args.reversal || (args.force && !args.asNormalBid) || args.stop || args.lowBid || !(args.person || args.asNormalBid)) return false
  if (!(isHeldLow(row) || (want > row.bidCents && !isSbSdCampaign(campaign))) || !stops.some((m) => m?.bidsSuppressedAt != null)) return false
  return !campaign || !(await brainOwnedCampaignIds([campaign.id])).has(campaign.id)
}

/**
 * Whatever is no person's change sends no higher bid while a stop is on (a plan's hour, a schedule, a rule, auto-bid, the bid brain): the engines look first and
 * skip a bid that a stop holds low, but a bid that the stop had left as it was looks free, and of two stops the second may not have been read. Neither does a
 * forced one of a person, nor their "Take back" of what an engine did (one of their own waits: rollback.service.ts hourWayBack); on a campaign the bid brain
 * runs a person's goes, see goesToMemory. Not the stop's own bids, nor what gives them back (STOPPED_AGAIN), nor Sponsored Brands and Display.
 */
async function raisesInAStop(args: BidWriter, bidCents: number, want: number | null | undefined, stops: ReadonlyArray<StopMark | null | undefined>, campaign: { id: string; adProduct?: string | null; type?: string | null } | null | undefined): Promise<boolean> {
  if (want == null || want <= bidCents || (args.lowBid && args.lowBid !== 'brain-back') || !stops.some((m) => stopsIt(args, m)) || isSbSdCampaign(campaign)) return false
  return !args.person || args.force === true || (args.reversal === true && !(campaign && (await brainOwnedCampaignIds([campaign.id])).has(campaign.id)))
}
/** No stop was on when this higher bid was looked at. It is written only while none has begun; else it is looked at once more. */
const goesNow = (args: BidWriter, bidCents: number, want: number | null | undefined, stops: ReadonlyArray<StopMark | null | undefined>): boolean =>
  want != null && want > bidCents && args.lowBid !== 'stop' && !stops.some((m) => stopsIt(args, m))

/**
 * The memory saved with this bid: the caller's, and — for a bid a stop gave back whose memory still waits for Amazon — the
 * new bid itself. Whatever sets that bid now (the hour's change, a rule, a person) is what a give-back asked again must put
 * back, not the bid from before it. Never an engine's bid at a stop's level: below 5¢ no engine sets a normal bid, and the
 * bid brain's forced lowering is a floor of its own (a Min-bid hour, a stock stop) whatever its height. But an hour that gives
 * its baseline back does set the normal bid, also one of 2 to 4¢: left out, the memory kept the hour's bid (a fixed 90¢ over a
 * default bid of 3¢), and the stop gave that back for good.
 */
function memoryToSave(args: { lowBid?: LowBidWrite | null; remember?: BidMemoryToSave | null; force?: boolean; actor?: string | null }, person: boolean, now: number, want: number | null | undefined, remembered: number | null): BidMemoryToSave {
  const aStops = want != null && !person && args.lowBid !== 'base-back' && (want < ENGINE_BID_FLOOR_CENTS || (args.force === true && want < now && (args.actor ?? '').startsWith(BID_BRAIN_ACTOR)))
  const follows = want != null && args.lowBid !== 'stop' && !aStops && remembered != null && now >= remembered && want !== remembered
  return { ...(follows ? { suppressedFromBidCents: want } : {}), ...(args.remember ?? {}) }
}
/** What a bid write moved of the row's memories: from, to. */
export const MEMORIES = ['suppressedFromBidCents', 'baseBidFromCents'] as const
export type MemoryMoves = Partial<Record<keyof BidMemoryToSave, { was: number | null; set: number }>>
/**
 * Null: nothing moved, or the write is a stop's, a give-back's or forced: those keep their memories themselves. `normal`: the
 * normal bid it sets. A row with no baseline yet says so (`was: null`): a baseline of that very number is the write's.
 */
function memoryMoves(args: { force?: boolean; lowBid?: LowBidWrite | null }, row: { suppressedFromBidCents: number | null; baseBidFromCents: number | null }, data: Record<string, unknown>, normal: number | null | undefined): MemoryMoves | null {
  if (args.force || args.lowBid) return null
  const moves: MemoryMoves = {}
  for (const k of MEMORIES) {
    const set = data[k]
    if (typeof set === 'number' && set !== row[k]) moves[k] = { was: row[k], set }
  }
  if (normal != null && row.baseBidFromCents == null) moves.baseBidFromCents ??= { was: null, set: normal }
  return Object.keys(moves).length ? moves : null
}
/** The bid brain's keyword bids (bid-brain/live-writer.ts). */
const BID_BRAIN_ACTOR = 'automation:bid-brain'

/** The refusal of a give-back's write on a row a stop holds now: the stop came after the give-back looked. */
const STOPPED_AGAIN: MutationOutcome = { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'stopped_again' }
/** A higher bid that nothing automatic sends now (raisesInAStop). Its writer asks again, as for one that was not saved (`isNotSent`). */
const STOP_IS_ON: MutationOutcome = { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: STOP_IS_ON_WORDS }
const givesBack = (lowBid: LowBidWrite | null | undefined) => lowBid === 'back' || lowBid === 'base-back'
/**
 * The other way round: a stop's low bid whose stop was lifted between the moment it was decided and the moment it is written.
 * Asked in the statement that writes the bid (STILL_STOPPED), so a lift that came first always wins.
 */
const STOP_IS_OVER: MutationOutcome = { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'not sent: the stop was lifted meanwhile, so nothing was changed' }
export const isStopOver = (o: Pick<MutationOutcome, 'error'>): boolean => o.error === STOP_IS_OVER.error
/** A stop in force on this ad group, or on its campaign: the condition of a stop's own write. */
const STILL_STOPPED = { OR: [{ bidsSuppressedAt: { not: null } }, { campaign: { bidsSuppressedAt: { not: null } } }] }
/** Who writes a bid, and as what. */
interface BidWriter { actor: string; person: boolean; reversal?: boolean; force?: boolean; asNormalBid?: boolean; stop?: boolean; lowBid?: LowBidWrite | null }
/** The bid brain carries out the low hours of a plan itself, and takes their mark away when the bids are back: that mark is no stop to it. */
const PLAN_MARKS = ['automation:rank-defend-', 'automation:rank-plan-', 'automation:dayparting-'], isBrain = (actor: string): boolean => actor.startsWith(BID_BRAIN_ACTOR)
const stopsIt = (args: { actor: string }, m: StopMark | null | undefined): boolean => m?.bidsSuppressedAt != null && !(isBrain(args.actor) && PLAN_MARKS.some((p) => m.bidsSuppressedBy?.startsWith(p)))
/** `stopsIt` in the statement that writes the bid. */
const stoppedFor = (args: { actor: string }) => {
  const mark = { bidsSuppressedAt: { not: null }, OR: [{ bidsSuppressedBy: null }, { NOT: PLAN_MARKS.map((p) => ({ bidsSuppressedBy: { startsWith: p } })) }] }
  return isBrain(args.actor) ? { OR: [mark, { campaign: mark }] } : STILL_STOPPED
}

export type AdEntityType = 'CAMPAIGN' | 'AD_GROUP' | 'AD_TARGET' | 'PRODUCT_AD' | 'PORTFOLIO'

// 1a (CM-4) — one list for the writer, the ads drain and the generic queue processors (ad-mutation-state.ts).
export type { AdSyncType }

export interface FieldChange {
  field: string
  oldValue: string | null
  newValue: string | null
}

export interface MutationOutcome {
  ok: boolean
  outboundQueueId: string | null
  bidHistoryIds: string[]
  /** AD.4 — id of the AdvertisingActionLog row this mutation wrote. */
  actionLogId: string | null
  error: string | null
  /**
   * 3A (Owner decided 2026-10-06) — a person's own write went past one of HIS limits: nothing was written; the screen
   * shows the warning and "Send anyway", which sends the same write again with `confirmOwnLimits`.
   */
  needsConfirmation?: { limits: OwnLimit[] }
  /**
   * ADS AUTONOMY W1-5 — a person's own bid edit (or a Claude request he approved) that moves more than the ads
   * strategy's largest bid change: sent (the step clamp never rewrites his edit, CM-19), and the sentence says whose
   * limit. Also kept on the action log (`evidence.strategyWarning`). The strategy's bid band is one of his own limits
   * and asks for his confirmation instead (`needsConfirmation`).
   */
  warnings?: string[]
  /**
   * Until when the queued write can be stopped (DELETE /advertising/mutations/:id, cancelPendingMutation): an ISO time, or
   * null when it went at once. Absent when nothing was queued.
   */
  stopUntil?: string | null
  /** The largest bid change per step moved the bid asked for (an engine's, a rule's): what was written instead. */
  stepped?: { wantedCents: number; bidCents: number }
  /**
   * Negative Targeting (2026-10-11) — the write was refused because the target is KEPT paused (waste/hold.ts): who holds
   * it, since when, until when and why. A person's screen offers "confirm the release" (releaseKeptPaused) or Negative
   * Targeting's Turn on.
   */
  keptPaused?: { by: string; byName: string; at: string; until: string | null; reason: string | null; needsRelease: true }
  /**
   * Editing correctness (group 3) — refused, nothing written and nothing queued: a value the caller judged its write
   * against (`expected`) is no longer the entity's. `field` is the first that moved, `now` the value it holds; `error`
   * says it in words.
   */
  changedSince?: { field: string; now: number | string | null }
  /**
   * The bid was set, and nothing was sent: a stop holds this row low, so the bid is its normal bid from now on and goes to
   * Amazon when the stop ends. `nowCents` = the stop's bid, which stays in force until then.
   */
  keptForAfterStop?: { bidCents: number; nowCents: number }
  /**
   * The bid was set, and nothing was sent: it is the number that is in force already, by an hour with bids of its own or by a stop. It is the normal bid from
   * now on, where `wasCents` was it before.
   */
  becameNormal?: { bidCents: number; wasCents: number }
  /** With `no_changes`: in an hour with bids of its own this number is the normal bid already. `by`: who set it ("you", a name); null: not known. */
  alreadyNormal?: { bidCents: number; by: string | null }
}

/** Editing correctness (group 3) — a caller's `expected` values: the entity's columns as the caller last saw them. */
export type ExpectedValues = Record<string, number | string | null>

/** The first expected field the row no longer holds, or null. */
function movedField(expected: ExpectedValues | null | undefined, row: Record<string, unknown>): string | null {
  if (!expected) return null
  return Object.keys(expected).find((f) => !sameToTheCent(row[f], expected[f])) ?? null
}
/** The compare-and-set filter of a local write: each expected column as the row read before the write held it. */
function casWhere(expected: ExpectedValues, row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.keys(expected).map((f) => [f, row[f] ?? null]))
}
const moneyWords = (n: number, currency: string | null | undefined) => {
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'EUR' }).format(n) } catch { return n.toFixed(2) }
}
/** The refusal when an expected value moved: nothing written, nothing queued, and what it is now. */
function changedSinceOutcome(field: string, nowRaw: unknown, saw: unknown, currency?: string | null): MutationOutcome {
  const now = comparable(nowRaw)
  const words = (v: number | string | null) => (v == null ? 'none' : field === 'dailyBudget' ? moneyWords(Number(v), currency) : String(v))
  const what = field === 'dailyBudget' ? '' : `${field} `
  return {
    ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null,
    error: `Changed since: now ${what}${words(now)} (the screen showed ${what}${words(comparable(saw))}). Nothing was written, so the newer value stands.`,
    changedSince: { field, now },
  }
}


/** 3A — the answer to a person's write past his own limits: nothing written, his "Send anyway" decides. */
export function needsConfirmationOutcome(limits: OwnLimit[]): MutationOutcome {
  return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: ownLimitsSentence(limits), needsConfirmation: { limits } }
}

/** 3A — the action log's evidence for a write a person sent past his own limits ("sent past <limit> by <person>"). */
function withSentPast(evidence: AdWriteEvidence | null | undefined, past: OwnLimit[], actor: AdsActor): AdWriteEvidence | null {
  if (!past.length) return evidence ?? null
  const seen = new Set<string>()
  const unique = past.filter((l) => (seen.has(l.reason) ? false : (seen.add(l.reason), true)))
  const line = sentPastSentence(unique, actor)
  return { ...(evidence ?? {}), sentPastOwnLimits: evidence?.sentPastOwnLimits ? `${evidence.sentPastOwnLimits}; ${line}` : line }
}

/**
 * W1-5 — the evidence a bid write keeps: the caller's, plus the strategy limits that moved it (`sources`), plus the
 * warning for a person's edit past the strategy's largest change. Null when there is nothing to say.
 */
function withStrategyEvidence(evidence: AdWriteEvidence | null | undefined, sources: WriteSources, warnings: string[]): AdWriteEvidence | null {
  if (!Object.keys(sources).length && !warnings.length) return evidence ?? null
  return {
    ...(evidence ?? {}),
    ...(Object.keys(sources).length ? { sources: { ...(evidence?.sources ?? {}), ...sources } } : {}),
    ...(warnings.length ? { strategyWarning: warnings.join('; ') } : {}),
  }
}

/**
 * 6a — Sponsored Products only (Owner decision S8, 2026-10-04; review G.1).
 *
 * W4-11 — `write` (null = Sponsored Products only, as before): a caller that may change Sponsored Brands and Display
 * (`allowSbSd`: a Claude request, which runs only once approved, by a person or the business's rule) describes its
 * write, and an SB/SD write Nexus sends to their own endpoints (adWriteRefusal) is not refused; the worker routes it
 * there. Every other caller — the engines, rules, schedules, sweeps and the screens' routes — passes none and stays
 * Sponsored Products only.
 *
 * The worker sends every write queued here to a Sponsored Products endpoint (/sp/campaigns, /sp/adGroups, /sp/keywords,
 * /sp/targets, /sp/productAds). A Sponsored Brands or Display id is unknown there: a budget lands nowhere, and a keyword
 * answered "not found" is marked orphaned although it is healthy, which then blocks every later write to it. Native
 * SB/SD updates are not built, so the write is refused here, before the local row, the queue or the audit change —
 * same placement as SYNC.1 / 1f, and loud. `error` carries the shared sentence, which routes show as it is.
 * A campaign whose ad product is not stated is not refused (`Campaign.type` is required; only a partial select lacks it).
 */
/** W4-11 — a Sponsored Brands or Display campaign (the two whose own endpoints Nexus sends some changes to). */
export function isSbSdCampaign(campaign: AdProductSource | null | undefined): boolean {
  const product = adProductOf(campaign)
  return product === SPONSORED_BRANDS || product === SPONSORED_DISPLAY
}

function adProductRefused(
  entity: AdEntityType, entityId: string, actor: string, campaign: AdProductSource | null | undefined, write: AdWrite | null = null,
): MutationOutcome | null {
  const refusal = adWriteRefusal(campaign, write, { unknown: 'allow' })
  if (!refusal) return null
  logger.warn('[ads-mutation] refused a write to a campaign that is not Sponsored Products', {
    entity, entityId, actor, adProduct: adProductOf(campaign),
  })
  return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: refusal }
}

/**
 * 4k — the entity's own bounds, asked BEFORE the local write (review 5.2).
 *
 * The worker's gate asked them only after Nexus had written its copy, so a refused bid or budget was marked SKIPPED
 * and Nexus kept showing a value Amazon never got, while the caller — a rule, a screen, Claude — was told `ok`. The
 * bounds depend on nothing but the entity and the new value, so they are asked here first, with the same
 * lowering-only suppression flag the worker hands the gate (`isSuppressionWrite`): a forced lowering still passes the
 * bid minimum, a forced raise does not. Refused → nothing local, no queue row, no audit row; `error` is the gate's
 * own sentence, and the refusal is recorded where the gate records its own (queueId null). Every other refusal can
 * only be known at dispatch; the worker puts those back (putBackRefusedWrite).
 */
async function boundsRefused(args: {
  entity: AdEntityType
  entityId: string
  campaign: EntityBoundsCampaign & { id: string } | null | undefined
  field: string
  intendedValueCents: number
  isSuppression: boolean
  /** 3A — a person's own write: his bounds ask for confirmation instead of refusing; `past` collects what he confirmed. */
  person?: boolean
  confirmOwnLimits?: boolean
  past?: OwnLimit[]
  /**
   * W1-5 — the ad group the bid lands in (the ads strategy band is its products'), and the strategy limits if already
   * read. The band is one of his own limits: a person's write past it asks for his confirmation like the bounds above.
   */
  adGroupId?: string | null
  strategy?: StrategyBidLimits
}): Promise<MutationOutcome | null> {
  if (!args.campaign) return null
  const denial = await entityBoundsDenial({
    campaignId: args.campaign.id,
    campaign: args.campaign,
    field: args.field,
    intendedValueCents: args.intendedValueCents,
    isSuppression: args.isSuppression,
    adGroupId: args.adGroupId ?? null,
    strategy: args.strategy,
  })
  if (!denial) return null
  if (args.person) {
    const limit: OwnLimit = { limit: denial.deniedAt as OwnLimitKind, reason: denial.reason }
    if (args.confirmOwnLimits) { args.past?.push(limit); return null }
    return needsConfirmationOutcome([limit])
  }
  logGateDeny(
    {
      queueId: null, marketplace: args.campaign.marketplace, payloadValueCents: args.intendedValueCents,
      campaignId: args.campaign.id, entityType: args.entity, entityId: args.entityId,
    },
    denial.reason,
    denial.deniedAt,
  )
  return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: denial.reason }
}

/** The money fields of a write — the same set as the ads worker's `VALUE_FIELDS` (1a): a portfolio id is not money. */
const VALUE_FIELDS = new Set(['bid', 'defaultBid', 'dailyBudget', 'budgetAmount'])

/**
 * CM-10 — the money a write moves, in cents, for the write gate's value cap, computed as the ads worker computes it
 * (`estimatePayloadValueCents`): bids are cents, a daily budget and a portfolio cap are euros, and only money fields count.
 */
export function writeValueCents(fieldChanges: FieldChange[]): number {
  let maxCents = 0
  for (const c of fieldChanges ?? []) {
    if (c.newValue == null || !VALUE_FIELDS.has(c.field)) continue
    const n = Number(c.newValue)
    if (!Number.isFinite(n)) continue
    // W4-12b — a portfolio's cap (budgetAmount) is in major units too, as the worker now counts it.
    maxCents = Math.max(maxCents, Math.round(c.field === 'dailyBudget' || c.field === 'budgetAmount' ? n * 100 : n))
  }
  return maxCents
}

/**
 * CM-10 — a person's edit from a screen (`askGate`) asks the write gate BEFORE Nexus writes its copy.
 *
 * The worker asks the gate only at dispatch, after the screen had already said "Enabled" or "Daily budget → €600": the
 * halt, the live-write allowlist, a pin, a spend ceiling, the day's budget movement, the market limits or the value cap
 * then refused it and the worker put the old value back in silence. This asks the same gate the same question, with
 * what the worker would hand it (the `user:` actor, every field, the money value, the value replaced), and a refusal is
 * answered at once in the gate's own words — nothing written, no queue row, no audit row; recorded as a gate refusal
 * (queueId null). It decides nothing itself: every rule is the gate's, and the worker still asks again at dispatch.
 * Honest writes (2026-10-07) — an engine may ask too: auto-bid passes `askGate`, so a bid the gate refuses (a campaign
 * off the live-write allowlist, a pin, the halt, Amazon's limits) is answered at once, with no local change — before,
 * Nexus showed the refused bid until the worker put the old one back, and the run counted it applied. The gate is
 * handed the engine's actor and no person mark, so it judges the write exactly as at dispatch. The other engines and
 * callers do not pass `askGate` and keep the queue-then-dispatch path.
 */
async function gateRefusedNow(args: {
  askGate?: boolean
  /** BID BRAIN pre-go-live — a retry already refused (and logged) on this data day: refused the same, not logged again. */
  quietRefusal?: boolean
  actor: AdsActor
  entity: AdEntityType
  entityId: string
  campaignId: string | null | undefined
  marketplace: string | null | undefined
  changes: FieldChange[]
  force?: boolean
  /** 1e — the route's person mark: the gate's halt / autonomy-OFF pass is decided there, the same as at dispatch. */
  manual?: boolean
  /** 3A — the person's "Send anyway"; `past` collects the own limits it was confirmed past. */
  confirmOwnLimits?: boolean
  past?: OwnLimit[]
  /** W1-5 — the ad group a bid lands in, as the worker hands it to the gate. */
  adGroupId?: string | null
  /** W4-11 — what the write is, as the worker hands it to the gate (an SB/SD write a caller may send). */
  write?: AdWrite | null
  /** AA-W2-12 — a deliberate pause or archive (`letsGo`): the gate treats it as letting go, as the worker does (isLetGoWrite). */
  letsGo?: boolean
  /** ONE BRAIN AB-5 — the written AD_TARGET is a negative: its status is its retire (the negatives lever), as at dispatch. */
  negative?: boolean
  /** The bid brain ends a floor of its own (low-bid-memory.ts endsBrainFloor), as at dispatch. */
  endsFloor?: boolean
}): Promise<MutationOutcome | null> {
  if (!args.askGate) return null
  const cents = (v: string | null | undefined, euros = false): number | null => {
    const n = v == null || String(v).trim() === '' ? NaN : Number(v)
    return Number.isFinite(n) ? Math.round(euros ? n * 100 : n) : null
  }
  // The worker's choice of the one judged field: the bid, else the budget, else the first.
  const bid = args.changes.find((c) => c.field === 'bid' || c.field === 'defaultBid')
  const budget = bid ? undefined : args.changes.find((c) => c.field === 'dailyBudget')
  const gate = await checkAdsWriteGate({
    marketplace: args.marketplace ?? null,
    payloadValueCents: writeValueCents(args.changes),
    // 1a (CM-23) — a portfolio is not a campaign: no campaign named, as at dispatch (null would read "unattributable").
    campaignId: args.entity === 'PORTFOLIO' ? undefined : args.campaignId ?? null,
    adGroupId: args.adGroupId ?? null,
    field: bid?.field ?? budget?.field ?? args.changes[0]?.field ?? null,
    fields: args.changes.map((c) => c.field),
    intendedValueCents: bid ? cents(bid.newValue) : budget ? cents(budget.newValue, true) : null,
    // AA-W2-12 — a deliberate pause lets go of spend as a suppression does: the worker's own test, so the answers agree.
    isSuppression: isSuppressionWrite(args.force === true, args.changes) || isLetGoWrite(args.letsGo === true, args.changes),
    actor: args.actor,
    previousValueCents: budget ? cents(budget.oldValue, true) : null,
    queueId: null,
    // 1e — what the worker hands the gate too (isPersonEdit off the queue row), so the two answers agree.
    manual: isPersonEdit(args.manual, args.actor),
    confirmOwnLimits: args.confirmOwnLimits === true,
    ...(args.endsFloor ? { endsFloor: true } : {}),
    ...(args.write ? { write: args.write } : {}),
    // ONE BRAIN AB-5 — the lever no field names (a negative's retire, a portfolio's own write), built as the worker builds it.
    ...queuedWriteLever({ entityType: args.entity, entityId: args.entityId, fields: args.changes.map((c) => c.field), negative: args.negative }),
  })
  if (gate.allowed !== false) {
    const past = (gate as { pastOwnLimits?: OwnLimit[] }).pastOwnLimits
    if (past?.length) args.past?.push(...past)
    return null
  }
  // 3A — his own limits: nothing written, his "Send anyway" decides.
  if (gate.deniedAt === 'needs_confirmation') return needsConfirmationOutcome(gate.ownLimits ?? [])
  if (!args.quietRefusal) logGateDeny(
    {
      queueId: null, marketplace: args.marketplace ?? null, payloadValueCents: writeValueCents(args.changes),
      campaignId: args.campaignId ?? null, entityType: args.entity, entityId: args.entityId,
    },
    gate.reason,
    gate.deniedAt,
  )
  return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: `Not sent to Amazon: ${gate.reason}` }
}

/** The campaign columns `boundsRefused` reads, for the selects below. */
const BOUNDS_SELECT = {
  minBidCents: true, maxBidCents: true, minBudgetCents: true, maxBudgetCents: true, portfolioId: true,
} as const

/**
 * AD.4 — Write a single AdvertisingActionLog row capturing the
 * before/after JSON snapshots. The rollback endpoint walks these to
 * invert each operation. The actor string is stored in `userId` to
 * unify human + automation writes under one column (the audit table
 * needs to round-trip the actor verbatim).
 */
// Exported for the bulksheet create path (AX-IE.9): a create goes through the
// ads-create services, which do not enqueue outbound work and so never reach the
// call sites below — but it still has to join the upload's change set, or Undo
// leaves behind the rows the import invented.
export async function writeAdvertisingActionLog(args: {
  actor: AdsActor
  actionType: string
  entityType: 'CAMPAIGN' | 'AD_GROUP' | 'AD_TARGET' | 'RETAIL_EVENT' | 'PRODUCT_AD'
  entityId: string
  payloadBefore: object
  payloadAfter: object
  outboundQueueId: string | null
  /**
   * AX-IE.6 — groups every write from one operation (a bulksheet upload, say)
   * under a single id so the whole set can be reverted together. `executionId`
   * has an index and no foreign key, so it takes any change-set id; rule
   * executions were simply its first user.
   */
  changeSetId?: string | null
  /**
   * ADX A2 — the measurement the decision rested on. Optional because an operator edit
   * or a rollback genuinely has nothing numeric to say; `packEvidence` returns null
   * rather than `{}` so "no evidence" stays distinguishable from "evidence captured".
   *
   * Until this parameter existed, every write through this function was structurally
   * incapable of recording evidence, whatever the caller knew. Measured on prod
   * 2026-08-05: update_placement_bidding wrote it on 100% of 764 rows because it calls
   * `audit()` directly, while AD_BID_UPDATE wrote it on 0 of 968 — not because the rank
   * engine lacked the numbers, but because there was nowhere to put them.
   */
  evidence?: AdWriteEvidence | null
  /**
   * W4-5 — a write that is never sent (a Nexus-only record removed: nothing at Amazon to change) is SKIPPED from the
   * start, so it never reads as waiting for a queue row it does not have. Default PENDING.
   */
  amazonResponseStatus?: 'PENDING' | 'SKIPPED' | /** Done, and Amazon had nothing to do with it. */ null
}, db: Pick<Tx, 'advertisingActionLog'> = prisma): Promise<string> {
  const row = await db.advertisingActionLog.create({
    data: {
      executionId: args.changeSetId ?? null,
      userId: args.actor,
      actionType: args.actionType,
      entityType: args.entityType,
      entityId: args.entityId,
      payloadBefore: args.payloadBefore,
      payloadAfter: args.payloadAfter,
      outboundQueueId: args.outboundQueueId,
      amazonResponseStatus: args.amazonResponseStatus === undefined ? 'PENDING' : args.amazonResponseStatus,
      // `as never` matches the existing audit() writer in ads-create.service.ts: AdWriteEvidence
      // is a closed interface and Prisma's InputJsonValue wants an index signature.
      evidence: (packEvidence(args.evidence) ?? undefined) as never,
    },
    select: { id: true },
  })
  return row.id
}

interface EnqueueArgs {
  entityType: AdEntityType
  entityId: string
  externalId: string | null
  syncType: AdSyncType
  marketplace: string | null
  fieldChanges: FieldChange[]
  actor: AdsActor
  reason: string | null
  applyImmediately: boolean // when true, holdUntil = NOW (no grace); a write a person approved goes at once too (holdUntilFor)
  /**
   * ADX G1 — deliberate suppression / restore, not optimisation.
   *
   * `force` already meant "bypass the 5¢ floor" locally (NP). It now travels to the
   * write gate as well, because ADX A1 added Campaign.minBidCents and a floor that
   * blocks a safety action is worse than no floor: suppressCampaignBids drives bids to
   * ~2¢, which is how the retail guard, budget stop-over-spend and Min-bid dayparting
   * windows all work under the no-pause rule. Without this the first operator to set a
   * min bound above 2¢ would have silently broken every one of them.
   *
   * The gate skips only the MINIMUM on a forced write. The maximum still binds — a
   * "suppression" that raises a bid is not a suppression.
   *
   * 2.2 — `force` alone does not make a write a suppression at the gate: restores and
   * base-bid deltas set it too, and those raise bids. The worker reads it back off the
   * queue row and the gate is told "suppression" only when `isSuppressionWrite` agrees.
   */
  force?: boolean
  /** 1e — a person's own edit (`isPersonEdit`, already checked). Kept on the queue row's JSON, like `force`; the worker hands it to the gate. */
  manual?: boolean
  /** 3A — the person confirmed "Send anyway" past his own limits; on the queue row's JSON, honoured by the gate only with `manual`. */
  confirmOwnLimits?: boolean
  /** One half of money that is moved from one budget to another: the same id on both halves. On the queue row's JSON, for a stop (stop-writes.ts moneyThatStands). */
  transfer?: string
  /** AA-W2-12 — a deliberate pause or archive (see isLetGoWrite). Kept on the queue row's JSON, like `force`; the worker hands it to the gate (and sends a marked archive as Amazon's delete). */
  letsGo?: boolean
  /**
   * W4-11 — a Sponsored Brands or Display write this layer let through (`allowSbSd`, adProductRefused). Kept on the queue
   * row's JSON, like `force`: the worker describes the write to the gate (and routes it to the SB/SD endpoints) only for
   * a row that carries it, so an SB/SD row any other path queued is still refused there.
   */
  sbSd?: boolean
  /**
   * What the write is to a stop's low bids (low-bid-memory.ts). Kept on the queue row's JSON, like `force`: the worker
   * forgets the remembered bid only when a give-back landed, and keeps asking Amazon while it is busy.
   */
  lowBid?: LowBidWrite | null
  /** The bid brain ends what it had lowered itself: the bid from before (normal-bid.ts endsBrainFloor). */
  backTo?: number | null
  /** The person's 20 seconds to stop it (stop-window.ts); who may ask: `leaves`. */
  stopWindow?: StopWindow | null
  /** An Undo: it waits as before, whoever asks. */
  reversal?: boolean
  /** What this bid moved of what the row remembers. Kept on the queue row's JSON: stopped in time, it goes back (putBackStopped). */
  remembered?: MemoryMoves | null
  /** What a waiting act needs to be done when its time is over (waiting-acts.ts). */
  act?: object
  /** The kept-paused hold this turn-on releases (waste/hold.ts). Kept the same way: stopped in time, it holds again. */
  releasedHold?: HoldColumns | null
  /**
   * Asked on what Amazon said just before (the pause at the month limit and its way back, limit-pause.service.ts): sent once, and not when it waited too long.
   * The queue never repeats it by itself: Nexus reads Amazon again first. On the queue row's JSON, like `force`; the worker tells the gate when it was asked.
   */
  oneTry?: boolean
}
/** A queued write: its row, until when it can be stopped (null: it went at once), and when its job comes (null: its press asks for it). */
interface Queued { id: string; stopUntil: string | null; jobDelayMs: number | null }
/** Nothing was queued, and why. */
type NotQueued = { refused: MutationOutcome }
const notQueued = (q: Queued | NotQueued | null): q is NotQueued => q != null && 'refused' in q

/** Nexus's own copy of the change, written with its queue row. False: its condition does not hold any more (another value now, a stop that is over). */
type LocalWrite = (tx: Tx) => Promise<boolean>

/**
 * Nothing was written: neither Nexus's copy nor the queue row, so nothing will be sent. Thrown, never returned, so that no
 * caller can count the change as made; a caller that goes on with other changes asks for this one at its next look.
 */
export class NotSentError extends Error {
  constructor(why: unknown) {
    super(`not sent: Nexus could not save the change, and nothing was changed (${why instanceof Error ? why.message.trim().split('\n').pop() : String(why)})`)
    this.name = 'NotSentError'
  }
}
/** A bulk's outcome for a bid that was not saved (NotSentError): not refused, only not done yet. */
export const isNotSent = (o: Pick<MutationOutcome, 'ok' | 'error'>): boolean => !o.ok && !!o.error?.startsWith('not sent:')
/**
 * For a loop over several writes, and for a write that must be put right when the next one fails: a write that could not be
 * saved is an outcome that says so (`not sent: …`) instead of an error that ends the whole run half-way.
 */
export const orNotSent = (write: Promise<MutationOutcome>): Promise<MutationOutcome> => write.catch((err: unknown): MutationOutcome => {
  if (!(err instanceof NotSentError)) throw err
  return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: err.message }
})
/** The database gave no connection in time: the transaction never began, so it may be tried again. */
export const neverBegan = (err: unknown): boolean => {
  const { code, message } = (err ?? {}) as { code?: string; message?: string }
  return code === 'P2024' || (code === 'P2028' && /unable to start a transaction/i.test(message ?? ''))
}
export const TRIES_TO_BEGIN = 3

/**
 * Nexus's copy and the queue row, together or not at all. The copy used to be written first and the queue row in a
 * transaction of its own: when the database was slow (no connection within 2 seconds) the row was not written, so Nexus
 * showed a bid of 2 cents that Amazon never got, and nobody looked again. One row is locked here (the entity's) and
 * the rest is inserted, so this waits for no lock that another writer could hold against it.
 * Null: the condition of `local` did not hold any more (a compare-and-set, a stop that is over); nothing was written.
 */
async function enqueueOutbound(args: EnqueueArgs, local: LocalWrite): Promise<Queued | NotQueued | null> {
  const { holdUntil, jobDelayMs, press } = leaves(args)
  // AX-ZD.1f — the queue row and its typed rows are now written in ONE
  // transaction. While AdMutation was bookkeeping only, a failed write there
  // was better swallowed than allowed to fail an operator's change. Now that
  // dispatch reads the typed rows, a half-write would be a SILENTLY DROPPED
  // write, which is the worst outcome available. Either both land or neither
  // does and the caller sees the error.
  const window = personsWindow()
  if (window?.press.stopped) return pressStopped(window.press)
  for (let tries = 1; ; tries++) {
    try {
      const queued = await prisma.$transaction(async (tx) => {
        if (window) await stillOpen(tx, window.press)
        if (!(await local(tx))) return null
        // Asked with the row locked: a person's change of the same field is either here already, or comes after this one.
        if (yieldsToPerson(args) && (await personsChangeWaits(tx, args.entityType, args.entityId, args.fieldChanges.map((c) => c.field))).size) throw new PersonsTurn()
        const id = await createQueueRow(tx, args, holdUntil, press)
        await recordAdMutations(tx, id, args, holdUntil, press)
        await stillMine(tx, id) // the question this is the yes to is still in this yes' hand, and notes the line
        return { id, stopUntil: holdUntil.getTime() > Date.now() ? holdUntil.toISOString() : null, jobDelayMs: press ? null : jobDelayMs }
      })
      if (queued && press) press.waiting.push({ id: queued.id, syncType: args.syncType })
      if (queued) personsWindow()?.queued.push({ outboundQueueId: queued.id, stopUntil: queued.stopUntil })
      return queued
    } catch (err) {
      if (err instanceof PressStopped) return pressStopped(window!.press)
      if (err instanceof CardGone) return { refused: { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: CARD_GONE } }
      if (err instanceof PersonsTurn) return { refused: { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: PERSONS_TURN } }
      if (neverBegan(err) && tries < TRIES_TO_BEGIN) continue
      logger.warn('[ads-mutation] a change was not saved — nothing was written, nothing is sent', { entityType: args.entityType, entityId: args.entityId, fields: args.fieldChanges.map((c) => c.field), actor: args.actor, tries, error: err instanceof Error ? err.message : String(err) })
      throw new NotSentError(err)
    }
  }
}

export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0]

/** What a rule, a plan or an engine hears while a person's change of the same field waits. As for a write that was not saved (`isNotSent`), it asks again at its next look. */
export const PERSONS_TURN = 'not sent: a person\'s change is on its way, and nothing automatic replaces it. It is looked at again after it arrived.'
class PersonsTurn extends Error {}
const pressStopped = (press: Press): { refused: MutationOutcome } => ({ refused: { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: stopWords(press) } })

/**
 * Nothing automatic replaces or outlives a person's change that waits (their 20 seconds, or the 5 minutes): a rule's 55 cents,
 * five seconds after a person's cut from 60 to 20, took the cut's place, and when it was refused itself the cut had never been
 * sent. What yields: every write of a rule, a plan or an engine, its undo too. Not a stop, its give-back or a pause (they win at once, and
 * the person's bid is remembered), and not a person's own act in a rule's name (their yes).
 */
const yieldsToPerson = (args: Pick<EnqueueArgs, 'actor' | 'manual' | 'lowBid' | 'force' | 'fieldChanges'>): boolean =>
  args.actor.startsWith('automation:') && !args.manual && !args.lowBid && personsWindow()?.act !== true
  && !isSuppressionWrite(args.force === true, args.fieldChanges) && !args.fieldChanges.some((c) => c.field === 'status' && c.newValue != null && c.newValue in LET_GO_STATUSES)

/** Which of these fields have a person's change that waits to be sent: their own edit, or their yes to a question. */
export async function personsChangeWaits(tx: Pick<Tx, 'adMutation' | 'outboundSyncQueue'>, entityType: AdEntityType, entityId: string, fields: readonly string[]): Promise<Set<string>> {
  return new Set((await personsChangesOf(tx, entityType, [entityId], fields)).map((w) => w.field))
}

/**
 * Asked before a write that is one of a group which only makes sense together (money moved between campaigns, a day's budget
 * split over them): which of these this writer would have to give way for. One half alone changed the total: when the cut of a
 * move waited and its raise went, 41 a day became 46. Nothing for a person's own act, as in `yieldsToPerson`.
 */
export async function givesWayFor(by: { actor: string; manual?: boolean }, entityType: AdEntityType, ids: readonly string[], field: string): Promise<Set<string>> {
  if (!ids.length || !by.actor.startsWith('automation:') || by.manual || personsWindow()?.act === true) return new Set()
  return new Set((await personsChangesOf(prisma, entityType, ids, [field])).map((w) => w.entityId))
}

async function personsChangesOf(tx: Pick<Tx, 'adMutation' | 'outboundSyncQueue'>, entityType: AdEntityType, ids: readonly string[], fields: readonly string[]): Promise<Array<{ entityId: string; field: string }>> {
  const waiting = await tx.adMutation.findMany({ where: { entityType, entityId: { in: [...ids] }, field: { in: [...fields] }, state: 'PENDING', outboundQueueId: { not: null } }, select: { entityId: true, field: true, outboundQueueId: true } })
  if (!waiting.length) return []
  const rows = await tx.outboundSyncQueue.findMany({ where: { id: { in: waiting.map((w) => w.outboundQueueId!) }, syncStatus: 'PENDING' }, select: { id: true, payload: true } })
  const persons = new Set(rows.filter((r) => { const p = r.payload as { manual?: unknown; yes?: unknown; pressId?: unknown; actor?: unknown } | null; return p?.manual === true || p?.yes != null || p?.pressId != null || String(p?.actor).startsWith('user:') }).map((r) => r.id))
  return waiting.filter((w) => persons.has(w.outboundQueueId!))
}

export type QueuedAct = Pick<Queued, 'id' | 'stopUntil'>
/** Queue what waits as a whole (waiting-acts.ts), with its job. `local`: what Nexus notes in the same transaction. Null: `local` said no. */
export async function queueWaiting(args: EnqueueArgs & { act: object }, local: (tx: Tx, yes: Yes | undefined) => Promise<boolean> = async () => true): Promise<QueuedAct | null> {
  const queued = await enqueueOutbound(args, (tx) => local(tx, personsWindow()?.yes))
  if (!queued || notQueued(queued)) return null // an automatic one never comes here
  await enqueueBullMQJob(queued, args.syncType)
  return queued
}

async function createQueueRow(tx: Tx, args: EnqueueArgs, holdUntil: Date, press: Press | undefined): Promise<string> {
  const row = await createOutboundRow(tx, {
    data: {
      // Campaign-level entities don't tie to a product/channel listing.
      // Leave both FKs null; the worker reads entityType from payload.
      productId: null,
      channelListingId: null,
      targetChannel: 'AMAZON',
      targetRegion: args.marketplace,
      syncStatus: 'PENDING',
      syncType: args.syncType,
      payload: {
        entityType: args.entityType,
        entityId: args.entityId,
        externalId: args.externalId,
        marketplace: args.marketplace,
        fieldChanges: args.fieldChanges,
        actor: args.actor,
        reason: args.reason,
        // ADX G1 — the worker hands this to the write gate so a deliberate
        // suppression is not blocked by Campaign.minBidCents. 2.2 — the ONLY record
        // of it: the typed rows have no column for it, so the worker reads it here.
        ...(args.force ? { force: true } : {}),
        // 1e — likewise the only record that a person made this edit (the typed rows have no column for it either).
        ...(args.manual ? { manual: true } : {}),
        // 3A — and that he confirmed sending it past his own limits.
        ...(args.manual && args.confirmOwnLimits ? { confirmOwnLimits: true } : {}),
        // AA-W2-12 — and that it is a deliberate pause (isLetGoWrite).
        ...(args.letsGo ? { letsGo: true } : {}),
        ...(args.transfer ? { transfer: args.transfer } : {}),
        // W4-11 — and that this layer let an SB/SD write through (EnqueueArgs.sbSd).
        ...(args.sbSd ? { sbSd: true } : {}),
        // What it is to a stop's low bids (EnqueueArgs.lowBid).
        // A forced write that is nothing to a stop says so (null): a row without the key is from an older release
        // (low-bid-memory.ts keepLostGiveBack).
        ...(args.lowBid || args.force ? { lowBid: args.lowBid ?? null } : {}),
        ...(args.backTo != null ? { backTo: args.backTo } : {}),
        ...(args.remembered ? { remembered: args.remembered } : {}),
        ...(args.releasedHold ? { releasedHold: args.releasedHold } : {}),
        ...(args.act ? { act: args.act } : {}),
        ...(args.oneTry ? { oneTry: true } : {}),
        // The press it belongs to, and who pressed: they may stop it (stop-writes.ts).
        ...(press ? { pressId: press.id } : {}),
        ...(personsWindow()?.press.by ? { pressedBy: personsWindow()!.press.by } : {}),
        // The yes it carries out: when all of its writes are stopped, the question waits again (stop-writes.ts).
        ...(personsWindow()?.yes ? { yes: personsWindow()!.yes } : {}),
      } as object,
      holdUntil,
      externalListingId: args.externalId,
      ...(args.oneTry ? { maxRetries: 1 } : {}),
    },
    select: { id: true },
  })
  return row.id
}

/**
 * AX-ZD.1 — write one typed `AdMutation` per changed field, alongside the queue row.
 *
 * The queue row carries every field change in a single JSON payload, which is
 * why the drift check cannot ask "is THIS field in flight?" and instead asks
 * "is anything in flight on this campaign?" — hiding real external edits. One
 * row per field is the whole point.
 *
 * AX-ZD.1f — no longer optional, and no longer swallowing. These rows are what
 * dispatch reads, so a missing one is a dropped write rather than a degraded
 * drift signal. It runs inside the enqueue transaction: either the queue row and
 * its typed rows both land, or the operator's PATCH fails loudly.
 */
async function recordAdMutations(
  tx: Tx,
  outboundQueueId: string,
  args: EnqueueArgs,
  holdUntil: Date,
  press: Press | undefined,
): Promise<void> {
  if (!args.fieldChanges.length) return
  const str = (v: unknown): string | null =>
    v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v)
  {
    await tx.adMutation.createMany({
      data: dedupeFieldChanges(args.fieldChanges).map((c) => ({
        entityType: args.entityType,
        entityId: args.entityId,
        externalEntityId: args.externalId,
        marketplace: args.marketplace,
        field: c.field,
        intendedValue: str(c.newValue),
        previousValue: str(c.oldValue),
        state: 'PENDING',
        actor: args.actor,
        ...(press ? { changeSetId: press.id } : {}), // its press: one indexed read finds all of its lines
        // The queue row id is the natural idempotency key: the dispatch path is
        // keyed on it, and one (queue row, field) pair is exactly one intent.
        idempotencyKey: `${outboundQueueId}:${c.field}`,
        holdUntil,
        outboundQueueId,
      })),
      skipDuplicates: true,
    })
  }
}

/**
 * AX-ZD.1f — collapse repeated fields, last-wins.
 *
 * The typed rows are keyed `${queueId}:${field}` and inserted with
 * `skipDuplicates`, so a repeated field would keep the FIRST occurrence and drop
 * the rest. The JSON path builds a plain object from the same array, so it keeps
 * the LAST. That is a silent divergence between two paths that must dispatch
 * identically — the operator would see the wrong value applied.
 *
 * No caller sends duplicates today, so this changes nothing now. It exists so
 * the two paths are equivalent by construction rather than by luck, because the
 * failure mode is a wrong bid reaching Amazon with nothing in the logs.
 */
export function dedupeFieldChanges(changes: FieldChange[]): FieldChange[] {
  const byField = new Map<string, FieldChange>()
  for (const c of changes) byField.set(c.field, c) // last wins, matching object-build
  return [...byField.values()]
}

/**
 * AX-ZD.1f — the dispatch payload, read from the typed rows.
 *
 * Dispatch used to parse a JSON blob on the queue row. That blob and the typed
 * rows are two records of one intent and could disagree; this makes the typed
 * rows authoritative and leaves OutboundSyncQueue owning delivery mechanics —
 * retries, dead-lettering, the grace window — which it does well.
 *
 * Returns null when there are no typed rows, and the caller falls back to the
 * blob. That is not defensive padding: rows enqueued before ZD.1 genuinely have
 * none, and dispatching nothing for them would silently drop an operator's
 * change. New rows always have them — the enqueue transaction guarantees it.
 */
export interface DispatchPayload {
  entityType: AdEntityType
  entityId: string
  externalId: string | null
  marketplace: string | null
  fieldChanges: FieldChange[]
  actor: string
  reason: string | null
}

export async function dispatchPayloadFromMutations(
  outboundQueueId: string,
): Promise<DispatchPayload | null> {
  const rows = await prisma.adMutation.findMany({
    where: { outboundQueueId },
    select: {
      entityType: true, entityId: true, externalEntityId: true, marketplace: true,
      field: true, intendedValue: true, previousValue: true, actor: true, state: true,
    },
    orderBy: { field: 'asc' },
  })
  if (!rows.length) return null
  const head = rows[0]!
  return {
    entityType: head.entityType as AdEntityType,
    entityId: head.entityId,
    externalId: head.externalEntityId,
    marketplace: head.marketplace,
    // 1a (CM-5) — a field a newer write replaced is never sent (supersedeOlderWrites). Typed rows that are all
    // superseded still answer a payload (with no changes), never null: null means "pre-ZD.1 row, read the JSON blob",
    // and that blob holds the old values.
    fieldChanges: rows.filter((r) => r.state !== 'SUPERSEDED').map((r) => ({
      field: r.field, oldValue: r.previousValue, newValue: r.intendedValue,
    })),
    actor: head.actor,
    // `reason` is audit prose, never dispatched, and lives on the queue row.
    // Recording it per field would duplicate it N times to no purpose.
    reason: null,
  }
}

/**
 * The fields whose value is money going out — a bid, a budget, a placement % — so that a
 * LOWER value always means less spend. Everything else (status, name, currency, strategy)
 * has no direction, and a write carrying one is never a suppression.
 */
const SPEND_FIELDS = new Set([
  'bid', 'defaultBid', 'dailyBudget', 'PLACEMENT_TOP', 'PLACEMENT_PRODUCT_PAGE', 'PLACEMENT_REST_OF_SEARCH',
])

/**
 * 2.2 — may the write gate treat this queued write as a suppression?
 *
 * The gate exempts a suppression from the account halt (and autonomy OFF), the minimum bid
 * bound and the bids authority pin, so the night floor (35→2¢), the retail guard and
 * stop-over-spend still land while automation is stopped.
 *
 * `force` is necessary but NOT sufficient. It means "skip the 5¢ floor and the change clamp"
 * in the mutation layer, and restoreCampaignBids, applyBaseBidDelta and revertBaseBidDelta set
 * it too — writes that can RAISE bids. Handing `force` to the gate as-is would let raises
 * pass a halt. So: force AND every field in the write is a spend field whose new value is
 * strictly below its old one. A raise, an unchanged value (a forced re-sync), an unknown old
 * or new value, or any field without a direction makes it NOT a suppression — fail closed.
 * Owner decision S1: while stopped, only value-lowering writes pass; a restore is refused.
 */
export function isSuppressionWrite(force: boolean, fieldChanges: FieldChange[]): boolean {
  if (!force || !fieldChanges?.length) return false
  // String() because a pre-ZD.1 JSON payload is untyped; '' is unknown, not zero.
  const num = (v: string | null): number | null => {
    const s = v == null ? '' : String(v).trim()
    const n = s === '' ? NaN : Number(s)
    return Number.isFinite(n) ? n : null
  }
  return fieldChanges.every((c) => {
    if (!SPEND_FIELDS.has(c.field)) return false
    const from = num(c.oldValue)
    const to = num(c.newValue)
    return from != null && to != null && to < from
  })
}

/**
 * ADS AUTONOMY AA-W2-12 — the statuses a deliberate pause writes, each with the statuses it may leave: it lets go of the
 * spend the entity had. AA-W2-13 — an archive lets go for good, from enabled or paused.
 */
const LET_GO_STATUSES: Readonly<Record<string, readonly string[]>> = { PAUSED: ['ENABLED'], ARCHIVED: ['ENABLED', 'PAUSED'] }

/**
 * AA-W2-12 — may the write gate treat this queued write as letting go, like a suppression (the halt never holds it)?
 * Only a deliberate pause or archive marks it (`letsGo`: pause-ads, archive-ads; Owner 2026-10-06: a real pause when he
 * allows that kind), and only when every field is a status that stops the entity serving (ENABLED → PAUSED; ENABLED or
 * PAUSED → ARCHIVED, which the worker also sends as Amazon's delete operation). A halt stops the machine from
 * reaching for more; it must never block it from letting go. An enable starts spend again and is never one, and a write
 * without the mark — a rule's or an engine's — is judged as before (isSuppressionWrite). Fail closed.
 */
export function isLetGoWrite(letsGo: boolean, fieldChanges: FieldChange[]): boolean {
  if (!letsGo || !fieldChanges?.length) return false
  return fieldChanges.every((c) => c.field === 'status' && (LET_GO_STATUSES[String(c.newValue)] ?? []).includes(String(c.oldValue)))
}

/** 4k — a queued field's column on its entity, and how its typed value reads back (undefined = cannot be read). */
type FieldColumn = { column: string; value: (v: string | null) => unknown }
const intColumn = (column: string): FieldColumn => ({ column, value: (v) => (v != null && /^-?\d+$/.test(v.trim()) ? Number(v) : undefined) })
const decimalColumn = (column: string): FieldColumn => ({ column, value: (v) => (v != null && v.trim() !== '' && Number.isFinite(Number(v)) ? v.trim() : undefined) })
const textColumn = (column: string, nullable = false): FieldColumn => ({ column, value: (v) => (v != null ? v : nullable ? null : undefined) })
const dateColumn = (column: string): FieldColumn => ({ column, value: (v) => (v == null ? null : Number.isNaN(Date.parse(v)) ? undefined : new Date(v)) })
/** W4-12b — a decimal that may be empty: a portfolio with no cap had no amount, and that is the value put back. */
const nullableDecimalColumn = (column: string): FieldColumn => ({ column, value: (v) => (v == null ? null : decimalColumn(column).value(v)) })
/** Every field the update helpers below write locally, per entity, in their own vocabulary. */
const LOCAL_COLUMNS: Partial<Record<AdEntityType, Record<string, FieldColumn>>> = {
  AD_TARGET: { bid: intColumn('bidCents'), status: textColumn('status') },
  AD_GROUP: { defaultBid: intColumn('defaultBidCents'), status: textColumn('status'), name: textColumn('name') },
  CAMPAIGN: {
    dailyBudget: decimalColumn('dailyBudget'), status: textColumn('status'), name: textColumn('name'),
    portfolioId: textColumn('portfolioId', true), biddingStrategy: textColumn('biddingStrategy'),
    dailyBudgetCurrency: textColumn('dailyBudgetCurrency'), endDate: dateColumn('endDate'),
  },
  PRODUCT_AD: { status: textColumn('status') },
  // W4-12b — a portfolio (updatePortfolioWithSync): a refused or unsent cap no longer stays in Nexus until the next sync.
  PORTFOLIO: {
    name: textColumn('name'), budgetAmount: nullableDecimalColumn('budgetAmount'),
    budgetCurrencyCode: textColumn('budgetCurrencyCode', true), budgetPolicy: textColumn('budgetPolicy', true),
    startDate: dateColumn('startDate'), endDate: dateColumn('endDate'),
  },
}

/**
 * 4k — put a write the gate refused back in Nexus (review 5.2).
 *
 * The update helpers below write Nexus's own copy when they queue a write; the worker asks the gate only at dispatch.
 * Bounds are now asked before that local write (boundsRefused), but the halt, the allowlist, a pin, a spend ceiling
 * and the day's budget movement can only be known at dispatch, so on every gate refusal the worker calls this and
 * each refused field goes back to the value Amazon has: the one the write replaced, or, when that one had never been sent either
 * (a newer change took its place while it waited), the one before it. One conditional update per field, matching on the
 * refused value: a newer change — a person, another writer, a sync from Amazon — is never overwritten. A field with
 * no column here is left as it is and named in `kept`. Same workspace context as the worker's job.
 */
export async function putBackRefusedWrite(payload: {
  entityType: string
  entityId: string
  fieldChanges: FieldChange[]
}, opts: {
  /**
   * Negative Targeting (review S4) — the queue row put back. A keyword's pause it carried that never reached Amazon (refused
   * at dispatch, cancelled in its window, or rejected for good) leaves no kept-paused hold behind: a hold set with it (at or
   * after the row's creation, a minute's margin) ends, its history row "kept_paused_ended".
   */
  queueId?: string | null
  /** The transaction it belongs to (a stop: the cancel and its put-back are one). */
  tx?: Tx
  /**
   * It was refused, not only not delivered: a person's bid that a stop's memory had followed is not what the stop gives back any
   * more (refused-wish.ts). Without it (Amazon busy, a write too old to send) the wish waits: its memories stay as they are.
   */
  refused?: boolean
} = {}): Promise<{ restored: string[]; kept: string[] }> {
  const db = opts.tx ?? prisma
  // A stop has looked at that itself (stop-writes.ts).
  const own = opts.queueId && !opts.tx ? await prisma.adMutation.findMany({ where: { outboundQueueId: opts.queueId }, select: { field: true, createdAt: true } }) : []
  const row = own.length ? (await prisma.outboundSyncQueue.findUnique({ where: { id: opts.queueId! }, select: { payload: true } }))?.payload as { remembered?: MemoryMoves | null; manual?: boolean } | null : null
  const columns = LOCAL_COLUMNS[payload.entityType as AdEntityType]
  const out = { restored: [] as string[], kept: [] as string[] }
  for (const c of dedupeFieldChanges(payload.fieldChanges ?? [])) {
    // String(): a pre-ZD.1 JSON payload is untyped, as in isSuppressionWrite.
    let oldValue = c.oldValue == null ? null : String(c.oldValue)
    const newValue = c.newValue == null ? null : String(c.newValue)
    const isBid = c.field === 'bid' || c.field === 'defaultBid', line = own.find((l) => l.field === c.field)
    // Nothing to put back but the normal bid: sent again as it was (a forced re-push), or back to the bid from before a wish that never left.
    const same = oldValue === newValue
    if (same && !(isBid && line)) continue
    let memory = isBid ? row?.remembered ?? null : null
    if (line) {
      ({ oldValue, memory } = await beforeTheUnsent(prisma, { entityType: payload.entityType, entityId: payload.entityId, field: c.field, queueId: opts.queueId!, createdAt: line.createdAt }, oldValue, memory))
      const stays = oldValue === newValue
      if (stays && isBid) await bidBack(payload, Number(newValue), null, memory, { person: row?.manual === true, refused: opts.refused === true })
      if (stays && !same) out.restored.push(c.field)
      if (stays || same) continue
    }
    const col = columns?.[c.field]
    const from = col?.value(oldValue)
    const to = col?.value(newValue)
    if (!col || from === undefined || to === undefined) { out.kept.push(c.field); continue }
    const where = { id: payload.entityId, [col.column]: to }
    const data = { [col.column]: from }
    let n = 0
    switch (payload.entityType) {
      case 'AD_TARGET':
        if (isBid && !opts.tx) n = await bidBack(payload, to as number, from as number, memory, { person: row?.manual === true, refused: opts.refused === true })
        else n = (await db.adTarget.updateMany({ where: where as Prisma.AdTargetWhereInput, data: data as Prisma.AdTargetUpdateManyMutationInput })).count
        break
      case 'AD_GROUP':
        if (isBid && !opts.tx) n = await bidBack(payload, to as number, from as number, memory, { person: row?.manual === true, refused: opts.refused === true })
        else n = (await db.adGroup.updateMany({ where: where as Prisma.AdGroupWhereInput, data: data as Prisma.AdGroupUpdateManyMutationInput })).count
        break
      case 'CAMPAIGN': n = (await db.campaign.updateMany({ where: where as Prisma.CampaignWhereInput, data: data as Prisma.CampaignUpdateManyMutationInput })).count; break
      case 'PRODUCT_AD': n = (await db.adProductAd.updateMany({ where: where as Prisma.AdProductAdWhereInput, data: data as Prisma.AdProductAdUpdateManyMutationInput })).count; break
      case 'PORTFOLIO': n = (await db.amazonAdsPortfolio.updateMany({ where: where as Prisma.AmazonAdsPortfolioWhereInput, data: data as Prisma.AmazonAdsPortfolioUpdateManyMutationInput })).count; break
    }
    ;(n > 0 ? out.restored : out.kept).push(c.field)
    // Negative Targeting (review S4) — the pause never reached Amazon: the hold it set ends with it.
    if (n > 0 && payload.entityType === 'AD_TARGET' && c.field === 'status' && newValue === 'PAUSED' && oldValue === 'ENABLED') {
      await endHoldOfUnsentPause(payload.entityId, opts.queueId ?? null, db)
    }
  }
  return out
}

/**
 * A bid that was not taken goes back (`to`; null: only its memories do), with what it had moved, as one:
 *   the baseline of an hour   a refused bid is no normal bid (one set inside a +20 % hour came back after the hour). Not a baseline
 *                             an engine saved with its own bid (`was` null, no person): its hour is still on, and asks from it.
 *   a stop's memory           a refused wish is not what the stop gives back (refused-wish.ts). Only not delivered, the wish is
 *                             still wanted: both memories stay.
 * Nothing when the bid is not the refused one any more.
 */
async function bidBack(payload: { entityType: string; entityId: string }, refusedCents: number, to: number | null, memory: MemoryMoves | null, how: { person: boolean; refused: boolean }): Promise<number> {
  const { suppressedFromBidCents: low, baseBidFromCents: base } = memory ?? {}
  const wishWaits = low != null && !how.refused
  return prisma.$transaction(async (tx) => {
    const set = async (where: Record<string, unknown>, data: Record<string, unknown>): Promise<number> => (payload.entityType === 'AD_GROUP'
      ? (await tx.adGroup.updateMany({ where: { id: payload.entityId, ...where }, data })).count
      : (await tx.adTarget.updateMany({ where: { id: payload.entityId, ...where }, data })).count)
    const column = payload.entityType === 'AD_GROUP' ? 'defaultBidCents' : 'bidCents', now = to ?? refusedCents
    const n = await set({ [column]: refusedCents }, { [column]: now })
    if (!n || wishWaits) return n
    if (base && (base.was != null || how.person)) await set({ [column]: now, baseBidFromCents: base.set }, { baseBidFromCents: base.was })
    if (low) await set({ [column]: now, suppressedFromBidCents: low.set }, { suppressedFromBidCents: low.was })
    return n
  })
}

/**
 * Negative Targeting (review S4) — a keyword's pause that never reached Amazon was put back to ENABLED: a kept-paused hold
 * set with it (keptPausedAt at or after the queue row's creation, less a minute: the hold is written just before its row)
 * ends, with its history row. An older hold — kept by an earlier pause — stays: Amazon still serves the keyword, which
 * the sync shows. Never throws: the put-back already happened.
 */
async function endHoldOfUnsentPause(targetId: string, queueId: string | null, db: Pick<Tx, 'adTarget' | 'outboundSyncQueue' | 'advertisingActionLog'>): Promise<void> {
  try {
    const row = await db.adTarget.findUnique({ where: { id: targetId }, select: HOLD_SELECT })
    if (!row?.keptPausedAt) return
    const queued = queueId ? await db.outboundSyncQueue.findUnique({ where: { id: queueId }, select: { createdAt: true } }) : null
    if (!queued || row.keptPausedAt.getTime() < queued.createdAt.getTime() - 60_000) return
    const { endHold } = await import('./waste/hold.js')
    await endHold({ targetId, hold: row, actor: 'automation:ads-sync-worker', why: 'the pause never reached Amazon (refused, cancelled or rejected), so there is nothing to keep paused' }, db)
  } catch (err) {
    logger.warn('[kept-paused] could not end the hold of an unsent pause', { targetId, queueId, error: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * AX-ZD.1 — project an `OutboundSyncQueue` outcome onto its typed mutations.
 *
 * Called from the worker at every point the queue row's status moves. This is
 * the half that makes the typed record safe to READ from: an unsettled row means
 * "in flight", so a record that is written but never settled would suppress
 * drift on its field indefinitely. `PENDING_TRUST_WINDOW_MS` bounds that failure
 * mode, but settling correctly is what stops it happening at all.
 *
 * Never throws: settlement bookkeeping must not fail a write that already
 * reached Amazon.
 */
export async function settleAdMutations(
  outboundQueueId: string,
  syncStatus: string,
  opts: { isDead?: boolean; error?: string | null } = {},
): Promise<void> {
  const state = stateForQueueStatus(syncStatus, opts.isDead ?? false)
  try {
    await prisma.adMutation.updateMany({
      where: { outboundQueueId, state: { in: [...IN_FLIGHT_STATES] } },
      data: {
        state,
        lastError: opts.error ?? null,
        ...(state === 'IN_FLIGHT' ? { attempts: { increment: 1 } } : {}),
        ...(isTerminal(state) ? { settledAt: new Date() } : {}),
      },
    })
  } catch (err) {
    logger.warn('[AX-ZD.1] mutation settle failed', {
      outboundQueueId, syncStatus, error: err instanceof Error ? err.message : String(err),
    })
  }
}

/**
 * AX-ZD.1e — claim an entity for writing, atomically.
 *
 * Amazon answers two concurrent writes to one entity with HTTP 423
 * ConcurrentModificationException, and the ads worker runs at concurrency 2, so
 * two jobs for the same campaign genuinely overlap.
 *
 * ZD.1b did this as check-then-act and I labelled it a mitigation, on the
 * grounds that a Postgres advisory lock — the natural fix — was unusable here
 * because pgbouncer transaction pooling detaches the lock from the client. That
 * is true of SESSION-scoped locks (`pg_advisory_lock`), which is why
 * `prisma migrate deploy` stalls against this database. It is NOT true of
 * TRANSACTION-scoped locks: `pg_advisory_xact_lock` releases at COMMIT, which is
 * exactly the unit transaction pooling preserves. Measured against this
 * database before relying on it — two concurrent holders serialised cleanly and
 * a try-lock from a second client correctly refused while held.
 *
 * So this is a real claim, not a mitigation.
 *
 * THE LOCK COVERS THE CHECK-AND-SET, NOT THE WRITE. Holding a transaction open
 * across an Amazon call — seconds, with retries — would pin a pooled server
 * connection for the whole round trip and turn a slow Amazon into a database
 * incident. It does not need to: once this commits, our row is IN_FLIGHT, and
 * any other claimer must take the same lock and will see it. The IN_FLIGHT
 * state is the exclusion token; the lock only makes acquiring it indivisible.
 *
 * Returns false when the entity is busy — the caller defers rather than failing,
 * so nothing is lost.
 *
 * VERIFIED BY `scripts/_zd1e-claim-verify.mts`, not by the unit suite. The
 * property that matters is Postgres lock behaviour under real concurrency, and
 * a mocked test would assert only that this function calls the mock. The
 * harness races two claims on one entity against the live database and checks
 * exactly one wins, the loser is refused while the winner is in flight, the
 * loser succeeds once it settles, and a different entity is never blocked.
 */
export async function claimEntityWrite(
  entityType: AdEntityType,
  entityId: string,
  outboundQueueId: string,
  now: Date = new Date(),
): Promise<boolean> {
  try {
    return await prisma.$transaction(async (tx) => {
      // Namespaced two-key form so this can never collide with another
      // advisory-lock user (Prisma's migrate lock included).
      const got = await tx.$queryRawUnsafe<Array<{ ok: boolean }>>(
        `SELECT pg_try_advisory_xact_lock(${ADS_LOCK_CLASS}, hashtext($1)) AS ok`,
        `${entityType}:${entityId}`,
      )
      // Another worker is inside the critical section for this entity right
      // now. Don't wait for it — deferring is cheaper than holding a connection.
      if (!got[0]?.ok) return false

      const blockers = await tx.adMutation.findMany({
        where: { entityType, entityId, state: 'IN_FLIGHT', NOT: { outboundQueueId } },
        select: { state: true, updatedAt: true },
      })
      if (blockers.some((b) => isBlockingWrite(b, now))) return false

      const claimed = await tx.adMutation.updateMany({
        where: { outboundQueueId, state: (await leftByAnEndedProcess(tx, outboundQueueId, now)) ? 'IN_FLIGHT' : 'PENDING' },
        data: { state: 'IN_FLIGHT', attempts: { increment: 1 } },
      })
      // A queue row enqueued before ZD.1 has no typed rows, so there is nothing
      // to claim and nothing to exclude on. Let it through: that is exactly the
      // pre-ZD.1 behaviour, and these drain within the retry ladder. One whose fields were all replaced has nothing to
      // claim either: let through, so the worker ends it. Put off, it came back every 20 seconds for a day, and was then
      // told as "never sent".
      return claimed.count > 0 || (await legacyRowWithNoMutations(tx, outboundQueueId))
    }, { timeout: 10_000 })
  } catch (err) {
    // Fail OPEN: if we cannot tell, let the write proceed. Amazon's 423 is
    // retryable and visible; a write blocked by a failed bookkeeping query
    // would be neither.
    logger.warn('[AX-ZD.1e] claim failed; proceeding unserialised', {
      outboundQueueId, error: err instanceof Error ? err.message : String(err),
    })
    return true
  }
}

/** Namespace for ads entity-write advisory locks. */
const ADS_LOCK_CLASS = 4242

/** 1a (CM-5) — the states of a newer write that make an older write to the same field pointless to send. */
const SUPERSEDING_STATES = ['PENDING', 'IN_FLIGHT', 'APPLIED'] as const

/**
 * 1a (CM-5) — a newer write to the same field wins; the older one is never sent.
 *
 * A write that failed with a retryable error (429, 5xx) went back to PENDING and was sent again later, after a newer
 * write to the same field had landed: Amazon then held the OLDER value while Nexus showed the newer one, and the next
 * sync pulled the older value into Nexus, so the latest edit was lost. Two writes queued close together (a person and a
 * rule, or two edits inside the grace window) were both sent, the older one for nothing.
 *
 * The worker calls this right after it claimed the queue row (its typed rows are IN_FLIGHT, so no other dispatch of
 * them runs). Each of the row's fields with a NEWER write for the same entity and field that is queued, being sent or
 * applied is marked SUPERSEDED and left out of the dispatch (`dispatchPayloadFromMutations`). A newer write that failed
 * or was cancelled supersedes nothing: this one is then still the latest intent that can land. Newer = created later;
 * the local copy is written in the same order, so the newest write is the value Nexus shows.
 *
 * `typed: false` — a row from before ZD.1 without typed rows; nothing is decided here.
 */
export async function supersedeOlderWrites(
  outboundQueueId: string,
): Promise<{ typed: boolean; superseded: string[]; remaining: number }> {
  const mine = await prisma.adMutation.findMany({
    where: { outboundQueueId },
    select: { id: true, entityType: true, entityId: true, field: true, state: true, createdAt: true, previousValue: true },
  })
  if (!mine.length) return { typed: false, superseded: [], remaining: 0 }
  const live = mine.filter((m) => (IN_FLIGHT_STATES as readonly string[]).includes(m.state))
  if (!live.length) return { typed: true, superseded: mine.filter((m) => m.state === 'SUPERSEDED').map((m) => m.field), remaining: 0 }
  const head = live[0]!
  const newer = await prisma.adMutation.findMany({
    where: {
      entityType: head.entityType,
      entityId: head.entityId,
      field: { in: live.map((m) => m.field) },
      state: { in: [...SUPERSEDING_STATES] },
      createdAt: { gt: new Date(Math.min(...live.map((m) => m.createdAt.getTime()))) },
      NOT: { outboundQueueId },
    },
    select: { id: true, field: true, state: true, createdAt: true, previousValue: true },
  })
  const superseded: string[] = []
  for (const m of live) {
    const next = newer.filter((n) => n.field === m.field && n.createdAt > m.createdAt).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0]
    if (!next) continue
    const moved = await prisma.adMutation.updateMany({
      where: { id: m.id, state: { in: [...IN_FLIGHT_STATES] } },
      data: {
        state: 'SUPERSEDED',
        settledAt: new Date(),
        lastError: 'superseded: a newer write to this field replaced it before it was sent',
      },
    })
    if (!moved.count) continue
    superseded.push(m.field)
    // The value this write was to replace is still the one at Amazon, so it is what the next write replaces. Kept for a
    // bid a stop remembers: without it, a floor and its give-back both waiting and the give-back refused put Nexus at the
    // floor Amazon never got.
    if (next.state === 'PENDING' && (m.previousValue ?? null) !== (next.previousValue ?? null) && (await bidIsRemembered(m.field, head.entityId))) {
      await prisma.adMutation.updateMany({ where: { id: next.id, state: 'PENDING' }, data: { previousValue: m.previousValue ?? null } })
    }
  }
  return { typed: true, superseded, remaining: live.length - superseded.length }
}

/** Is this field a bid whose row remembers one: a stop holds it, or an hour's base-bid change does? */
async function bidIsRemembered(field: string, id: string): Promise<boolean> {
  const select = { suppressedFromBidCents: true, baseBidFromCents: true } as const
  const row = field === 'bid' ? await prisma.adTarget.findUnique({ where: { id }, select })
    : field === 'defaultBid' ? await prisma.adGroup.findUnique({ where: { id }, select }) : null
  return row?.suppressedFromBidCents != null || row?.baseBidFromCents != null
}

/**
 * A process that ended between the claim of a write and the taking of its queue row left the typed rows IN_FLIGHT and the
 * queue row waiting. Not claimed again, such a write was put off every 20 seconds for a day. Only when the claim is older than
 * any call lasts (isBlockingWrite): a worker that is sending now keeps its claim, or an older and a newer write of one bid
 * could be on their way together.
 */
async function leftByAnEndedProcess(tx: Pick<Tx, 'adMutation' | 'outboundSyncQueue'>, outboundQueueId: string, now: Date): Promise<boolean> {
  const own = await tx.adMutation.findMany({ where: { outboundQueueId, state: { in: ['PENDING', 'IN_FLIGHT'] } }, select: { state: true, updatedAt: true } })
  if (!own.length || own.some((m) => m.state === 'PENDING' || isBlockingWrite(m, now))) return false
  return (await tx.outboundSyncQueue.findUnique({ where: { id: outboundQueueId }, select: { syncStatus: true } }))?.syncStatus === 'PENDING'
}

async function legacyRowWithNoMutations(
  tx: { adMutation: { count: (a: unknown) => Promise<number> } },
  outboundQueueId: string,
): Promise<boolean> {
  return (await tx.adMutation.count({ where: { outboundQueueId, state: { not: 'SUPERSEDED' } } })) === 0
}

/**
 * AX-ZD.3b — every in-flight field, for every entity of a type, in ONE query.
 *
 * `pendingWriteFields` asks per entity, which is right for a single campaign and
 * wrong inside the settings-sync loop: that runs per campaign across every
 * profile, so it issued one query per campaign per poll and would grow linearly
 * with the account.
 *
 * Unfiltered by entity on purpose. AdMutation holds only UNDELIVERED writes —
 * everything else has settled to a terminal state — so this set is naturally
 * tiny (normally empty) regardless of how many campaigns exist. `take` is a
 * backstop against a pathological backlog rather than an expected path, and it
 * logs rather than truncating silently, because a silent cap here would quietly
 * stop protecting the entities past the limit.
 */
export async function pendingWriteFieldsByEntity(
  entityType: AdEntityType,
  fields: readonly string[],
  now: Date = new Date(),
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>()
  if (!fields.length) return out
  const LIMIT = 5_000
  try {
    const rows = await prisma.adMutation.findMany({
      where: { entityType, field: { in: [...fields] }, state: { in: [...IN_FLIGHT_STATES] } },
      select: { entityId: true, field: true, state: true, createdAt: true },
      take: LIMIT,
    })
    if (rows.length === LIMIT) {
      logger.warn('[AX-ZD.3b] in-flight mutation set hit the cap; entities beyond it are unprotected this pass', {
        entityType, limit: LIMIT,
      })
    }
    for (const r of rows) {
      if (!isBelievablyPending(r, now)) continue
      const set = out.get(r.entityId) ?? new Set<string>()
      set.add(r.field)
      out.set(r.entityId, set)
    }
    return out
  } catch {
    // Fail OPEN, same as the per-entity form: reporting drift we caused costs a
    // minute, suppressing a real one loses an operator's edit.
    return out
  }
}

/**
 * CM-16 — the local COLUMNS a sync from Amazon must not overwrite, per entity id: the column of every field with an
 * undelivered write (queued, in its grace window, or being sent). Only the 20-minute settings sync held these back;
 * the keyword/target resync and the v1 export ingest wrote Amazon's older value over an operator's queued edit, so
 * the screen showed the old value after a successful save and the engines read it until the next sync.
 *
 * Same source as that hold-back (`pendingWriteFieldsByEntity`, one query, fails open), translated to the column names
 * the syncs write (`bid` → `bidCents`, `defaultBid` → `defaultBidCents`), so a sync can drop them by key with
 * `holdBackPendingFields`.
 */
export async function pendingWriteColumnsByEntity(
  entityType: AdEntityType,
  now: Date = new Date(),
): Promise<Map<string, Set<string>>> {
  const columns = LOCAL_COLUMNS[entityType] ?? {}
  const byField = await pendingWriteFieldsByEntity(entityType, Object.keys(columns), now)
  const out = new Map<string, Set<string>>()
  for (const [entityId, fields] of byField) {
    out.set(entityId, new Set([...fields].map((f) => columns[f]?.column ?? f)))
  }
  return out
}

/** CM-16 — the same, for one entity (a row that changed after a sync took its snapshot). */
export async function pendingWriteColumns(
  entityType: AdEntityType,
  entityId: string,
  now: Date = new Date(),
): Promise<Set<string>> {
  const columns = LOCAL_COLUMNS[entityType] ?? {}
  const fields = await pendingWriteFields(entityType, entityId, Object.keys(columns), now)
  return new Set([...fields].map((f) => columns[f]?.column ?? f))
}

/**
 * AX-ZD.1 — which of these fields have a write in flight on this entity?
 *
 * The replacement for the campaign-wide JSON scan. One query, field-scoped, so a
 * queued budget change no longer explains away a name edit.
 *
 * Fails OPEN (empty set) on error: if we cannot tell, we report drift rather
 * than suppress it. An operator investigating a drift that turns out to be our
 * own pending write loses a minute; a suppressed drift loses their edit.
 */
export async function pendingWriteFields(
  entityType: AdEntityType,
  entityId: string,
  fields: readonly string[],
  now: Date = new Date(),
): Promise<Set<string>> {
  if (!fields.length) return new Set()
  try {
    const rows = await prisma.adMutation.findMany({
      where: {
        entityType, entityId,
        field: { in: [...fields] },
        state: { in: [...IN_FLIGHT_STATES] },
      },
      select: { field: true, state: true, createdAt: true },
    })
    return new Set(rows.filter((r) => isBelievablyPending(r, now)).map((r) => r.field))
  } catch {
    return new Set()
  }
}

async function writeBidHistory(args: {
  entityType: AdEntityType
  entityId: string
  campaignId: string | null
  fieldChanges: FieldChange[]
  actor: AdsActor
  reason: string | null
}): Promise<string[]> {
  const ids: string[] = []
  for (const change of args.fieldChanges) {
    const row = await prisma.campaignBidHistory.create({
      data: {
        entityType: args.entityType,
        entityId: args.entityId,
        campaignId: args.campaignId,
        field: change.field,
        oldValue: change.oldValue,
        newValue: change.newValue,
        changedBy: args.actor,
        reason: args.reason,
      },
      select: { id: true },
    })
    ids.push(row.id)
  }
  return ids
}

// Bound on how long we'll wait for the BullMQ enqueue before giving up and
// letting the cron drain handle the row. When Redis is unreachable ioredis
// *hangs* on connect rather than throwing, so a bare try/catch isn't enough —
// without this cap the operator's PATCH response blocked for the full ioredis
// connect timeout (observed as curl HTTP 000 on prod). The row is already
// persisted to OutboundSyncQueue, so timing out here is safe.
const ENQUEUE_TIMEOUT_MS = Number(process.env.NEXUS_ADS_ENQUEUE_TIMEOUT_MS ?? 1500)

async function enqueueBullMQJob({ id: queueRowId, jobDelayMs }: Queued, syncType: AdSyncType): Promise<void> {
  if (jobDelayMs == null) return // its press asks for all of its jobs when it closes
  // Best-effort BullMQ enqueue. If Redis is down/slow or the queue isn't
  // initialized, the row still sits in OutboundSyncQueue and gets drained by
  // the cron fallback (drain-ads-sync). Never block or fail the operator write.
  try {
    const { adsSyncQueue } = await import('../../lib/queue.js')
    const add = adsSyncQueue
      .add(syncType, { queueId: queueRowId, syncType }, { delay: jobDelayMs, jobId: adsSyncJobId(queueRowId) })
      .then(() => undefined)
      .catch((err: unknown) => {
        logger.warn('[ads-mutation] BullMQ enqueue failed (cron drain will handle)', {
          queueRowId, syncType, error: err instanceof Error ? err.message : String(err),
        })
      })
    // Cap the wait — a hung Redis connect must not stall the HTTP response.
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, ENQUEUE_TIMEOUT_MS))
    await Promise.race([add, timeout])
  } catch (err) {
    logger.warn('[ads-mutation] BullMQ enqueue setup failed (cron drain will handle)', {
      queueRowId, syncType, error: err instanceof Error ? err.message : String(err),
    })
  }
}

// ── Update helpers ────────────────────────────────────────────────────

export interface CampaignPatch {
  name?: string
  portfolioId?: string | null
  dailyBudget?: number
  dailyBudgetCurrency?: string
  status?: 'ENABLED' | 'PAUSED' | 'ARCHIVED'
  biddingStrategy?: 'LEGACY_FOR_SALES' | 'AUTO_FOR_SALES' | 'MANUAL'
  endDate?: Date | null
  /** P2b — a Sponsored Display campaign's start date (sent on its own route only: set-campaign-settings asks it for SD). */
  startDate?: Date
}

export async function updateCampaignWithSync(args: {
  campaignId: string
  patch: CampaignPatch
  /** ADX A2 — the measurement behind this write; threaded to AdvertisingActionLog.evidence. */
  evidence?: AdWriteEvidence | null
  actor: AdsActor
  reason?: string | null
  applyImmediately?: boolean
  /** The person's 20 seconds to stop it (stop-window.ts). Honoured for a person's own change only; a stop goes at once. */
  stopWindow?: StopWindow
  /** AX-IE.6 — tag this write as part of a revertible change set. */
  changeSetId?: string | null
  /** 1e — a person's own edit from a screen (see isPersonEdit). Set only by the routes. */
  manual?: boolean
  /** CM-10 — a person's edit from a screen: ask the write gate before writing (gateRefusedNow). */
  askGate?: boolean
  /** 3A — the person's "Send anyway" past his own limits (honoured only for a person's own write). */
  confirmOwnLimits?: boolean
  /** AA-W2-12 — a deliberate pause or archive (pause-ads, archive-ads): the halt does not hold it (isLetGoWrite). Nothing else is skipped. */
  letsGo?: boolean
  /** One half of money that is moved to another budget (EnqueueArgs.transfer). */
  transfer?: string
  /**
   * W4-11 — a Claude request: a Sponsored Brands or Display campaign's daily budget and on/off state are sent to their
   * own endpoints (see adProductRefused). Absent: Sponsored Products only, as before. P2b — and a Sponsored Display
   * campaign's name, start and end date, portfolio and archive.
   */
  allowSbSd?: boolean
  /** The pause at the month limit and its way back: one try, no repeat by the queue (EnqueueArgs.oneTry). */
  oneTry?: boolean
  /**
   * Editing correctness (group 3) — the values the caller judged this write against: the Ad Manager's bulk budget sends
   * the daily budget it showed (read through a cache up to 5 minutes old); a person's Undo the values the change it puts
   * back had set. When the campaign no longer holds them (a budget schedule, an engine, another person changed it), the
   * write is refused, nothing written or queued, and says what it is now. The local write is compare-and-set on the row
   * read here, so a write that lands in between is never overwritten either. Absent: as before.
   */
  expected?: ExpectedValues | null
}): Promise<MutationOutcome> {
  // Item 6 (group 3 review) — a budget to the cent before anything else reads it: written, logged and compared as one value.
  if (args.patch.dailyBudget != null) args.patch = { ...args.patch, dailyBudget: budgetToTheCent(args.patch.dailyBudget) }
  const existing = await prisma.campaign.findUnique({
    where: { id: args.campaignId },
    select: {
      ...BOUNDS_SELECT, // 4k
      id: true,
      name: true,
      portfolioId: true,
      externalCampaignId: true,
      marketplace: true,
      dailyBudget: true,
      dailyBudgetCurrency: true,
      status: true,
      biddingStrategy: true,
      endDate: true,
      startDate: true, // P2b
      adProduct: true, // 6a
      type: true,
      costType: true, // how a Display campaign pays (limit-pause.ts)
      budgetJson: true, // W4-11 — an SB lifetime budget is not set from Nexus
    },
  })
  if (!existing) {
    return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'not_found' }
  }
  // Editing correctness (group 3) — see `expected`: judged on the row just read, before anything is asked or written.
  const seen = args.patch.dailyBudget == null ? undefined : mustBe('CAMPAIGN', args.campaignId, 'budget') // a yes: from the value the page showed, or not at all
  if (seen !== undefined) args = { ...args, expected: { ...args.expected, dailyBudget: seen / 100 } }
  const movedNow = movedField(args.expected, existing)
  if (movedNow) return changedSinceOutcome(movedNow, (existing as Record<string, unknown>)[movedNow], args.expected![movedNow], existing.dailyBudgetCurrency)
  // 6a — see adProductRefused. W4-11 — the write, described from the patch, for a caller that may change SB/SD.
  const sbSdWrite: AdWrite | null = args.allowSbSd === true
    ? { entity: 'CAMPAIGN', fields: Object.entries(args.patch).filter(([, v]) => v !== undefined).map(([k]) => k), toStatus: args.patch.status ?? null }
    : null
  const notSp = adProductRefused('CAMPAIGN', args.campaignId, args.actor, existing, sbSdWrite)
  if (notSp) return notSp
  // P2b — a start date goes out on the Sponsored Display route only; the Sponsored Products update sends none, so it would
  // read as done while Amazon kept the old one.
  if (args.patch.startDate != null && adProductOf(existing) !== SPONSORED_DISPLAY) {
    return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'Nexus changes the start date of a Sponsored Display campaign only, so nothing was sent to Amazon.' }
  }

  // SYNC.1 — see isSchedulingEngineActor. Refuse before the diff, so the refusal does not depend on
  // whether the status happens to differ this tick: an engine asking for a campaign state at all is
  // the thing that is wrong. Refused loudly, because a silent no-op here would look like the write
  // landed and put us straight back to guessing.
  if (args.patch.status != null && isSchedulingEngineActor(args.actor)) {
    logger.warn('[ads-mutation] refused engine campaign-status write', {
      campaignId: args.campaignId, actor: args.actor,
      from: existing.status, to: args.patch.status, reason: args.reason ?? null,
    })
    return {
      ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null,
      error: 'engine_may_not_set_campaign_status',
    }
  }
  // AB-12 — the brain's state writer asks for the status only, PAUSED or ENABLED (brainStatePatchRefusal).
  const brainPatch = brainStatePatchRefusal(args.actor, args.patch as Record<string, unknown>)
  if (brainPatch) {
    logger.warn('[ads-mutation] refused a brain state write that is not a pause or a resume', { campaignId: args.campaignId, actor: args.actor, patch: Object.keys(args.patch) })
    return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: brainPatch }
  }
  // The writer of the month limit's pause asks for on or off, and for nothing else (limit-pause.ts).
  const limitPatch = limitPausePatchRefusal(args.actor, args.patch)
  if (limitPatch) {
    logger.warn('[ads-mutation] refused a write of the month limit that is not a pause or its way back', { campaignId: args.campaignId, patch: Object.keys(args.patch) })
    return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: limitPatch }
  }
  // 1f — see isAutomatedPause. Same placement and reasoning as SYNC.1: before the diff, and loud. AB-12 — except the brain's
  // own pause for a stop of several days (isBrainStatePause), which the gate is asked about below before anything is written.
  // And except the pause at the month limit of a campaign that very low bids cannot stop (isLimitPause), asked the same way.
  if (isAutomatedPause(args.actor, args.patch.status) && !isBrainStatePause(args) && !isLimitPause(args, existing)) {
    logger.warn('[ads-mutation] refused automated campaign pause', {
      campaignId: args.campaignId, actor: args.actor, from: existing.status, reason: args.reason ?? null,
    })
    return {
      ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null,
      error: 'automation_may_not_pause_campaign',
    }
  }

  // Diff: only audit fields the patch actually changes.
  const changes: FieldChange[] = []
  let syncType: AdSyncType = 'AD_BUDGET_UPDATE'
  if (args.patch.name != null && args.patch.name !== existing.name) {
    changes.push({
      field: 'name',
      oldValue: existing.name,
      newValue: args.patch.name,
    })
    syncType = 'AD_CAMPAIGN_NAME_UPDATE'
  }
  if (args.patch.portfolioId !== undefined && (args.patch.portfolioId ?? null) !== (existing.portfolioId ?? null)) {
    changes.push({
      field: 'portfolioId',
      oldValue: existing.portfolioId ?? null,
      newValue: args.patch.portfolioId ?? null,
    })
    syncType = 'AD_CAMPAIGN_PORTFOLIO_UPDATE'
  }
  if (args.patch.dailyBudget != null && Number(existing.dailyBudget) !== args.patch.dailyBudget) {
    changes.push({
      field: 'dailyBudget',
      oldValue: String(existing.dailyBudget),
      newValue: String(args.patch.dailyBudget),
    })
    syncType = 'AD_BUDGET_UPDATE'
  }
  if (args.patch.dailyBudgetCurrency && args.patch.dailyBudgetCurrency !== existing.dailyBudgetCurrency) {
    changes.push({
      field: 'dailyBudgetCurrency',
      oldValue: existing.dailyBudgetCurrency,
      newValue: args.patch.dailyBudgetCurrency,
    })
  }
  if (args.patch.status && args.patch.status !== existing.status) {
    changes.push({
      field: 'status',
      oldValue: existing.status,
      newValue: args.patch.status,
    })
    syncType = 'AD_ENTITY_STATE_UPDATE'
  }
  if (args.patch.biddingStrategy && args.patch.biddingStrategy !== existing.biddingStrategy) {
    changes.push({
      field: 'biddingStrategy',
      oldValue: existing.biddingStrategy,
      newValue: args.patch.biddingStrategy,
    })
    syncType = 'AD_BIDDING_STRATEGY_UPDATE'
  }
  if (args.patch.endDate !== undefined && args.patch.endDate?.toISOString() !== existing.endDate?.toISOString()) {
    changes.push({
      field: 'endDate',
      oldValue: existing.endDate?.toISOString() ?? null,
      newValue: args.patch.endDate?.toISOString() ?? null,
    })
  }
  const startMoves = args.patch.startDate != null && args.patch.startDate.toISOString() !== existing.startDate.toISOString()
  if (startMoves) changes.push({ field: 'startDate', oldValue: existing.startDate.toISOString(), newValue: args.patch.startDate!.toISOString() })
  if (changes.length === 0) {
    return { ok: true, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'no_changes' }
  }
  // 3A — a person's own write past his own limits asks for his confirmation; `past` is what he confirmed it past.
  const person = isPersonEdit(args.manual, args.actor)
  const confirmOwnLimits = person && args.confirmOwnLimits === true
  const past: OwnLimit[] = []
  // 4k — see boundsRefused: a budget outside the campaign's own bounds is refused before Nexus writes it.
  if (changes.some((c) => c.field === 'dailyBudget')) {
    // A person's number is never changed silently: one under Amazon's lowest budget of the market is refused, with words.
    const tooLow = person ? budgetFloorRefusal(Math.round((args.patch.dailyBudget as number) * 100), existing) : null
    if (tooLow) return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: tooLow }
    const refused = await boundsRefused({
      entity: 'CAMPAIGN', entityId: args.campaignId, campaign: existing, field: 'dailyBudget',
      intendedValueCents: Math.round((args.patch.dailyBudget as number) * 100), isSuppression: false,
      person, confirmOwnLimits, past,
    })
    if (refused) return refused
  }
  const atDispatch = await gateRefusedNow({
    askGate: args.askGate, actor: args.actor, entity: 'CAMPAIGN', entityId: args.campaignId,
    campaignId: existing.id, marketplace: existing.marketplace, changes,
    manual: args.manual, confirmOwnLimits, past, write: sbSdWrite, letsGo: args.letsGo,
  })
  if (atDispatch) return atDispatch

  // Capture payloadBefore snapshot BEFORE we write to local row.
  const payloadBefore = {
    name: existing.name,
    portfolioId: existing.portfolioId,
    dailyBudget: Number(existing.dailyBudget),
    dailyBudgetCurrency: existing.dailyBudgetCurrency,
    status: existing.status,
    biddingStrategy: existing.biddingStrategy,
    endDate: existing.endDate?.toISOString() ?? null,
    // P2b — only when this write moves it (every other write's audit row keeps its shape).
    ...(startMoves ? { startDate: existing.startDate.toISOString() } : {}),
  }

  // Local write
  const data: Record<string, unknown> = {}
  if (args.patch.name != null) data.name = args.patch.name
  if (args.patch.portfolioId !== undefined) data.portfolioId = args.patch.portfolioId
  if (args.patch.dailyBudget != null) data.dailyBudget = args.patch.dailyBudget
  if (args.patch.dailyBudgetCurrency) data.dailyBudgetCurrency = args.patch.dailyBudgetCurrency
  if (args.patch.status) data.status = args.patch.status
  if (args.patch.biddingStrategy) data.biddingStrategy = args.patch.biddingStrategy
  if (args.patch.endDate !== undefined) data.endDate = args.patch.endDate
  if (startMoves) data.startDate = args.patch.startDate
  // Editing correctness (group 3) — compare-and-set when the caller named what it expects: a write that landed since the
  // read above leaves this one unwritten and unqueued.
  const local: LocalWrite = async (tx) => {
    if (args.expected) return (await tx.campaign.updateMany({ where: { id: args.campaignId, ...casWhere(args.expected, existing) }, data })).count > 0
    await tx.campaign.update({ where: { id: args.campaignId }, data })
    return true
  }

  const queued = await enqueueOutbound({
    entityType: 'CAMPAIGN',
    entityId: args.campaignId,
    externalId: existing.externalCampaignId,
    syncType,
    marketplace: existing.marketplace,
    fieldChanges: changes,
    actor: args.actor,
    reason: args.reason ?? null,
    applyImmediately: args.applyImmediately ?? false,
    stopWindow: args.stopWindow,
    manual: person,
    confirmOwnLimits,
    letsGo: args.letsGo,
    transfer: args.transfer,
    sbSd: sbSdWrite != null && isSbSdCampaign(existing),
    ...(args.oneTry ? { oneTry: true } : {}),
  }, local)
  if (notQueued(queued)) return queued.refused
  if (queued == null) {
    const now = await prisma.campaign.findUnique({ where: { id: args.campaignId } })
    const field = (now && movedField(args.expected, now)) ?? Object.keys(args.expected!)[0]!
    return changedSinceOutcome(field, (now as Record<string, unknown> | null)?.[field], args.expected![field], existing.dailyBudgetCurrency)
  }

  const outboundQueueId = queued.id
  const bidHistoryIds = await writeBidHistory({
    entityType: 'CAMPAIGN',
    entityId: args.campaignId,
    campaignId: args.campaignId,
    fieldChanges: changes,
    actor: args.actor,
    reason: args.reason ?? null,
  })

  const payloadAfter = {
    ...payloadBefore,
    ...(args.patch.name != null ? { name: args.patch.name } : {}),
    ...(args.patch.portfolioId !== undefined ? { portfolioId: args.patch.portfolioId } : {}),
    ...(args.patch.dailyBudget != null ? { dailyBudget: args.patch.dailyBudget } : {}),
    ...(args.patch.dailyBudgetCurrency ? { dailyBudgetCurrency: args.patch.dailyBudgetCurrency } : {}),
    ...(args.patch.status ? { status: args.patch.status } : {}),
    ...(args.patch.biddingStrategy ? { biddingStrategy: args.patch.biddingStrategy } : {}),
    ...(args.patch.endDate !== undefined ? { endDate: args.patch.endDate?.toISOString() ?? null } : {}),
    ...(startMoves ? { startDate: args.patch.startDate!.toISOString() } : {}),
  }
  const actionLogId = await writeAdvertisingActionLog({
    changeSetId: args.changeSetId ?? null,
    actor: args.actor,
    actionType: syncType,
    entityType: 'CAMPAIGN',
    evidence: withSentPast(args.evidence, past, args.actor),
    entityId: args.campaignId,
    payloadBefore,
    payloadAfter,
    outboundQueueId,
  })

  // ONE BRAIN AB-2 — a person's own bidding strategy (or a request a person approved) on a campaign the bid brain owns
  // becomes its STRATEGY hold: the stop recipe leaves it alone until the hold ends. Inert unless the brain owns the
  // campaign; never fails this write. AB-17 — a switch the brain itself asked for is no person's strategy (its change set).
  if (person && changes.some((c) => c.field === 'biddingStrategy')) {
    const { recordStrategyHold } = await import('./bid-brain/brain-holds.js')
    await recordStrategyHold({ campaignId: args.campaignId, actor: args.actor, manual: person, reason: args.reason ?? null, changeSetId: args.changeSetId ?? null, queueId: outboundQueueId })
  }

  await enqueueBullMQJob(queued, syncType)

  return { ok: true, outboundQueueId, bidHistoryIds, actionLogId, error: null, stopUntil: queued.stopUntil }
}

export interface AdGroupPatch {
  defaultBidCents?: number
  status?: 'ENABLED' | 'PAUSED' | 'ARCHIVED'
  /** CM-15 — a rename, sent to Amazon like the status and the default bid. */
  name?: string
}

export async function updateAdGroupWithSync(args: {
  adGroupId: string
  patch: AdGroupPatch
  /** ADX A2 — the measurement behind this write; threaded to AdvertisingActionLog.evidence. */
  evidence?: AdWriteEvidence | null
  actor: AdsActor
  reason?: string | null
  applyImmediately?: boolean
  /** The person's 20 seconds to stop it (stop-window.ts). Honoured for a person's own change only; a stop goes at once. */
  stopWindow?: StopWindow
  force?: boolean // NP — bypass the 5¢ floor for deliberate bid suppression/restore
  forceResync?: boolean // WC — push to Amazon even if the local value is unchanged (one-time re-sync of stale Amazon state)
  /** AX-IE.6 — tag this write as part of a revertible change set. */
  changeSetId?: string | null
  /** 1e — a person's own edit from a screen (see isPersonEdit). Set only by the routes. */
  manual?: boolean
  /**
   * 1e — an Undo (rollback.service.ts): a person's click, but it puts an old value back rather than choosing a new
   * bid, so it does not replace the no-pause floor's memory; reverseOne puts the memory back from the action log.
   */
  reversal?: boolean
  /** CM-10 — a person's edit from a screen: ask the write gate before writing (gateRefusedNow). */
  askGate?: boolean
  /** 3A — the person's "Send anyway" past his own limits (honoured only for a person's own write). */
  confirmOwnLimits?: boolean
  /** AA-W2-12 — a deliberate pause or archive (pause-ads, archive-ads): the halt does not hold it (isLetGoWrite). Unlike `force`, nothing else is skipped. */
  letsGo?: boolean
  /**
   * P2b — a Claude request (or its suppression and undo): a Sponsored Display ad group's name, default bid and state
   * (archive too) are sent to its own endpoint (see adProductRefused). Absent: Sponsored Products only, as before.
   */
  allowSbSd?: boolean
  /** An engine's one-off change (a price that moved): it changes the normal bid, as a person's does (goesToMemory, setsNormalBid). */
  asNormalBid?: boolean
  /** What this write is to a stop's low bids (EnqueueArgs.lowBid). Set by ads-bid-suppression.service.ts and its engines, and by a "Take back" after an hour (rollback.service.ts). */
  lowBid?: LowBidWrite | null
  /** The bid memory saved in the SAME write as the bid, so no crash or concurrent settle can leave one without the other. */
  remember?: BidMemoryToSave | null
  /** Editing correctness (group 3) — the values this write is judged against (see updateCampaignWithSync `expected`). */
  expected?: ExpectedValues | null
}): Promise<MutationOutcome> {
  const person = isPersonEdit(args.manual, args.actor)
  const existing = await prisma.adGroup.findUnique({
    where: { id: args.adGroupId },
    select: {
      id: true,
      name: true,
      externalAdGroupId: true,
      defaultBidCents: true,
      suppressedFromBidCents: true, // 1e (CM-9)
      baseBidFromCents: true,
      bidsSuppressedAt: true, bidsSuppressedBy: true,
      status: true,
      orphanedAt: true,
      campaign: { select: { id: true, marketplace: true, name: true, adProduct: true, type: true, costType: true, bidsSuppressedAt: true, bidsSuppressedBy: true, ...BOUNDS_SELECT } },
    },
  })
  if (!existing) {
    return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'not_found' }
  }
  // Editing correctness (group 3) — see `expected`.
  const seen = args.patch.defaultBidCents == null ? undefined : mustBe('AD_GROUP', args.adGroupId, 'bid') // a yes: from the value the page showed, or not at all
  if (seen !== undefined) args = { ...args, expected: { ...args.expected, defaultBidCents: seen } }
  const movedNow = movedField(args.expected, existing)
  if (movedNow) return changedSinceOutcome(movedNow, (existing as Record<string, unknown>)[movedNow], args.expected![movedNow])
  // 6a — see adProductRefused. P2b — the write, described from the patch, for a caller that may change SD.
  const sbSdWrite: AdWrite | null = args.allowSbSd === true
    ? { entity: 'AD_GROUP', fields: [args.patch.defaultBidCents != null ? 'defaultBid' : null, args.patch.status ? 'status' : null, args.patch.name ? 'name' : null], toStatus: args.patch.status ?? null }
    : null
  const notSp = adProductRefused('AD_GROUP', args.adGroupId, args.actor, existing.campaign, sbSdWrite)
  if (notSp) return notSp
  // 1f — see isAutomatedPause: an automation lowers an ad group's bids, it never pauses it.
  if (isAutomatedPause(args.actor, args.patch.status)) {
    logger.warn('[ads-mutation] refused automated ad-group pause', {
      adGroupId: args.adGroupId, actor: args.actor, from: existing.status, reason: args.reason ?? null,
    })
    return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'automation_may_not_pause_ad_group' }
  }
  // AX2.0 — same guard as AdTarget: Amazon says this ad group is gone, so stop
  // regenerating writes for it. `force` is the operator's re-test path.
  if (existing.orphanedAt && !args.force) {
    return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'entity_orphaned' }
  }
  if (givesBack(args.lowBid) && [existing, existing.campaign].some((m) => m?.bidsSuppressedAt != null)) return STOPPED_AGAIN
  // A stop holds it low: the bid is the normal bid, for when the stop ends (goesToMemory).
  const kept = (await goesToMemory({ ...args, person }, { bidCents: existing.defaultBidCents, suppressedFromBidCents: existing.suppressedFromBidCents }, args.patch.defaultBidCents, [existing, existing.campaign], existing.campaign)) ? args.patch.defaultBidCents! : null
  if (kept == null && await raisesInAStop({ ...args, person }, existing.defaultBidCents, args.patch.defaultBidCents, [existing, existing.campaign], existing.campaign)) return STOP_IS_ON
  const now: BidRow = { id: existing.id, status: existing.status, bidCents: existing.defaultBidCents, suppressedFromBidCents: existing.suppressedFromBidCents, baseBidFromCents: existing.baseBidFromCents }
  const onlyNormal = kept == null && becomesNormal(args, person, now, args.patch.defaultBidCents)
  const changes: FieldChange[] = []
  let syncType: AdSyncType = 'AD_BID_UPDATE'
  if (kept == null && args.patch.defaultBidCents != null && (args.forceResync || args.patch.defaultBidCents !== existing.defaultBidCents)) {
    changes.push({
      field: 'defaultBid',
      oldValue: String(existing.defaultBidCents),
      newValue: String(args.patch.defaultBidCents),
    })
    syncType = 'AD_BID_UPDATE'
  }
  if (args.patch.status && args.patch.status !== existing.status) {
    changes.push({
      field: 'status',
      oldValue: existing.status,
      newValue: args.patch.status,
    })
    syncType = 'AD_ENTITY_STATE_UPDATE'
  }
  // CM-15 — a rename was a local `prisma.adGroup.update` in the route: never sent to Amazon, no audit row, and the v1
  // ingest wrote Amazon's name back within two hours. It now travels like the other two fields. A name-only change
  // rides AD_ENTITY_STATE_UPDATE because that type is on every list that dispatches, drains and reclaims ad writes
  // (the campaign rename's own type is not yet — CM-4); the worker sends whatever fields the row carries.
  const newName = args.patch.name?.trim()
  if (newName && newName !== existing.name) {
    changes.push({ field: 'name', oldValue: existing.name, newValue: newName })
    if (changes.length === 1) syncType = 'AD_ENTITY_STATE_UPDATE'
  }
  if (changes.length === 0 && kept == null && !onlyNormal) {
    // 1e (CM-9) — see keepPersonBidThroughRestore: a person confirming the bid the floor holds keeps it.
    await keepPersonBidThroughRestore('AD_GROUP', args.adGroupId, person && !args.reversal, args.patch.defaultBidCents, existing.suppressedFromBidCents)
    if (person && now.baseBidFromCents != null && args.patch.defaultBidCents === now.baseBidFromCents) return alreadyNormal('AD_GROUP', args.adGroupId, now.baseBidFromCents, args.actor)
    return { ok: true, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'no_changes' }
  }

  // Floor on bid — AD.3's automation handler reuses this; same
  // safety belongs in the user path so a slip-up can't zero impressions.
  // 1e (CM-19) — a person's floor is Amazon's own minimum in the market (bidFloorRefusal).
  const belowFloor = !args.force && args.patch.defaultBidCents != null
    ? bidFloorRefusal(args.patch.defaultBidCents, person, existing.campaign?.marketplace, 'defaultBid', existing.campaign) // P2b — an SD ad group's floor is SD's
    : null
  if (belowFloor) {
    return {
      ok: false,
      outboundQueueId: null,
      bidHistoryIds: [],
      actionLogId: null,
      error: belowFloor,
    }
  }
  // 3A — see updateCampaignWithSync.
  const confirmOwnLimits = person && args.confirmOwnLimits === true
  const past: OwnLimit[] = []
  // 4k — see boundsRefused. W1-5 — with the ads strategy band of this ad group's products.
  if (kept != null || onlyNormal || changes.some((c) => c.field === 'defaultBid')) {
    const refused = await boundsRefused({
      entity: 'AD_GROUP', entityId: args.adGroupId, campaign: existing.campaign, field: 'defaultBid',
      intendedValueCents: args.patch.defaultBidCents as number, isSuppression: isSuppressionWrite(args.force === true, changes),
      person, confirmOwnLimits, past, adGroupId: args.adGroupId,
    })
    if (refused) return refused
  }
  const nowOnly = kept != null && changes.length === 0
  if (nowOnly) return keepForAfterStop('AD_GROUP', args, existing, existing.defaultBidCents, kept!, existing.campaign?.id ?? null, withSentPast(args.evidence, past, args.actor))
  if (onlyNormal && changes.length === 0) return saveNormal('AD_GROUP', args, now, withSentPast(args.evidence, past, args.actor))
  const atDispatch = await gateRefusedNow({
    askGate: args.askGate, actor: args.actor, entity: 'AD_GROUP', entityId: args.adGroupId,
    campaignId: existing.campaign?.id, marketplace: existing.campaign?.marketplace, changes, force: args.force,
    manual: args.manual, confirmOwnLimits, past, adGroupId: args.adGroupId, letsGo: args.letsGo, write: sbSdWrite,
  })
  if (atDispatch) return atDispatch

  // 1e (CM-9) — a person's bid on an ad group the no-pause floor holds is the bid the restore puts back. The memory it
  // replaces is kept in the action log (both payloads), so an Undo of this edit puts the memory back too.
  const replacesMemory = (kept != null || (setsNormalBid(args, person) && !args.reversal && (!args.force || args.asNormalBid === true) && existing.suppressedFromBidCents != null)) && args.patch.defaultBidCents != null
    && existing.suppressedFromBidCents !== args.patch.defaultBidCents
  const notes = args.patch.defaultBidCents != null && kept == null && notesNormalBid(args, person), lowNow = notes ? lowNowOf({ ...existing, bidCents: existing.defaultBidCents }) : {}
  const payloadBefore = {
    name: existing.name,
    defaultBidCents: existing.defaultBidCents,
    status: existing.status,
    ...(replacesMemory ? { suppressedFromBidCents: existing.suppressedFromBidCents ?? existing.defaultBidCents } : {}),
    ...(notes ? { normalBidCents: existing.baseBidFromCents } : {}),
  }

  const data: Record<string, unknown> = {}
  if (kept == null && args.patch.defaultBidCents != null) data.defaultBidCents = args.patch.defaultBidCents
  if (args.patch.status) data.status = args.patch.status
  if (replacesMemory) data.suppressedFromBidCents = args.patch.defaultBidCents
  Object.assign(data, newBaseline(setsNormalBid(args, person), args, args.patch.defaultBidCents, existing.baseBidFromCents), memoryToSave(args, person, existing.defaultBidCents, args.patch.defaultBidCents, existing.suppressedFromBidCents))
  if (newName) data.name = newName
  // Editing correctness (group 3) — compare-and-set when the caller named what it expects (see updateCampaignWithSync). A stop's own bid, and one that is kept
  // for the end of a stop that had left this row as it was, only while the stop is there.
  const atStop = args.lowBid === 'stop' || (kept != null && !isHeldLow({ ...existing, bidCents: existing.defaultBidCents })), noStop = goesNow({ ...args, person }, existing.defaultBidCents, args.patch.defaultBidCents, [existing, existing.campaign])
  const local: LocalWrite = async (tx) => {
    if (args.expected || atStop || noStop) return (await tx.adGroup.updateMany({ where: { id: args.adGroupId, ...(args.expected ? casWhere(args.expected, existing) : {}), ...(atStop ? STILL_STOPPED : noStop ? { NOT: stoppedFor(args) } : {}) }, data })).count > 0
    await tx.adGroup.update({ where: { id: args.adGroupId }, data })
    return true
  }

  const queued = await enqueueOutbound({
    entityType: 'AD_GROUP',
    entityId: args.adGroupId,
    externalId: existing.externalAdGroupId,
    syncType,
    marketplace: existing.campaign?.marketplace ?? null,
    fieldChanges: changes,
    actor: args.actor,
    reason: args.reason ?? null,
    applyImmediately: args.applyImmediately ?? false,
    stopWindow: args.stopWindow,
    reversal: args.reversal,
    remembered: memoryMoves(args, existing, data, setsNormalBid(args, person) ? args.patch.defaultBidCents : null),
    force: args.force,
    manual: person,
    confirmOwnLimits,
    letsGo: args.letsGo,
    sbSd: sbSdWrite != null && isSbSdCampaign(existing.campaign),
    lowBid: args.lowBid,
  }, local)
  if (notQueued(queued)) return queued.refused
  if (queued == null && noStop && (await prisma.adGroup.count({ where: { id: args.adGroupId, ...stoppedFor(args) } })) > 0) return args.reversal ? STOPPED_AGAIN : updateAdGroupWithSync(args) // it waits now
  if (queued == null && !args.expected) return STOP_IS_OVER
  if (queued == null) {
    const now = await prisma.adGroup.findUnique({ where: { id: args.adGroupId } })
    const moved = now && movedField(args.expected, now)
    if (!moved && atStop) return STOP_IS_OVER
    const field = moved ?? Object.keys(args.expected!)[0]!
    return changedSinceOutcome(field, (now as Record<string, unknown> | null)?.[field], args.expected![field])
  }

  const outboundQueueId = queued.id
  const bidHistoryIds = await writeBidHistory({
    entityType: 'AD_GROUP',
    entityId: args.adGroupId,
    campaignId: existing.campaign?.id ?? null,
    fieldChanges: changes,
    actor: args.actor,
    reason: args.reason ?? null,
  })

  const payloadAfter = {
    ...payloadBefore,
    ...(kept == null && args.patch.defaultBidCents != null ? { defaultBidCents: args.patch.defaultBidCents } : {}),
    ...(args.patch.status ? { status: args.patch.status } : {}),
    ...(replacesMemory ? { suppressedFromBidCents: args.patch.defaultBidCents } : {}),
    ...(notes ? { normalBidCents: data.baseBidFromCents ?? existing.baseBidFromCents } : {}),
    ...(args.lowBid === 'back' ? { gaveBack: true } : {}), // no Undo of it alone (rollback.service.ts isGiveBackLog)
    ...stopBidNote({ lowBid: args.lowBid, from: existing.defaultBidCents, to: args.patch.defaultBidCents, remembered: existing.suppressedFromBidCents }), // what the brake counts
    ...(newName ? { name: newName } : {}),
  }
  const actionLogId = await writeAdvertisingActionLog({
    changeSetId: args.changeSetId ?? null,
    actor: args.actor,
    actionType: syncType,
    entityType: 'AD_GROUP',
    evidence: withSentPast(args.evidence, past, args.actor),
    entityId: args.adGroupId,
    payloadBefore: { ...payloadBefore, ...lowNow },
    payloadAfter,
    outboundQueueId,
  })

  await enqueueBullMQJob(queued, syncType)
  return { ok: true, outboundQueueId, bidHistoryIds, actionLogId, error: null, stopUntil: queued.stopUntil, ...(kept != null ? { keptForAfterStop: { bidCents: kept, nowCents: existing.defaultBidCents } } : {}) }
}

// AF.5 — product ad enable/pause. Status-only (product ads carry no bid).
export async function updateProductAdWithSync(args: {
  productAdId: string
  status: 'ENABLED' | 'PAUSED' | 'ARCHIVED'
  actor: AdsActor
  reason?: string | null
  applyImmediately?: boolean
  /** The person's 20 seconds to stop it (stop-window.ts). Honoured for a person's own change only; a stop goes at once. */
  stopWindow?: StopWindow
  /** AX-IE.6 — tag this write as part of a revertible change set. */
  changeSetId?: string | null
  /** 1e — a person's own edit from a screen (see isPersonEdit). Set only by the routes. */
  manual?: boolean
  /** CM-10 — a person's edit from a screen: ask the write gate before writing (gateRefusedNow). */
  askGate?: boolean
  /** 3A — the person's "Send anyway" past his own limits (honoured only for a person's own write). */
  confirmOwnLimits?: boolean
  /** AA-W2-12 — a deliberate pause or archive (pause-ads, archive-ads): the halt does not hold it (isLetGoWrite). Nothing else is skipped. */
  letsGo?: boolean
  /** P2b — a Claude request: a Sponsored Display product ad's state (archive too) is sent to its own endpoint (adProductRefused). */
  allowSbSd?: boolean
}): Promise<MutationOutcome> {
  const existing = await prisma.adProductAd.findUnique({
    where: { id: args.productAdId },
    select: { id: true, externalAdId: true, status: true, adGroup: { select: { campaign: { select: { id: true, marketplace: true, name: true, adProduct: true, type: true } } } } },
  })
  if (!existing) return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'not_found' }
  // 6a — see adProductRefused. P2b — the write described, for a caller that may change SD.
  const sbSdWrite: AdWrite | null = args.allowSbSd === true ? { entity: 'PRODUCT_AD', fields: ['status'], toStatus: args.status } : null
  const notSp = adProductRefused('PRODUCT_AD', args.productAdId, args.actor, existing.adGroup?.campaign, sbSdWrite)
  if (notSp) return notSp
  if (args.status === existing.status) return { ok: true, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'no_changes' }

  const changes: FieldChange[] = [{ field: 'status', oldValue: existing.status, newValue: args.status }]
  const atDispatch = await gateRefusedNow({
    askGate: args.askGate, actor: args.actor, entity: 'PRODUCT_AD', entityId: args.productAdId,
    campaignId: existing.adGroup?.campaign?.id, marketplace: existing.adGroup?.campaign?.marketplace, changes,
    manual: args.manual, letsGo: args.letsGo, write: sbSdWrite,
  })
  if (atDispatch) return atDispatch
  const local: LocalWrite = async (tx) => { await tx.adProductAd.update({ where: { id: args.productAdId }, data: { status: args.status } }); return true }
  const queued = await enqueueOutbound({
    entityType: 'PRODUCT_AD',
    entityId: args.productAdId,
    externalId: existing.externalAdId,
    syncType: 'AD_ENTITY_STATE_UPDATE',
    marketplace: existing.adGroup?.campaign?.marketplace ?? null,
    fieldChanges: changes,
    actor: args.actor,
    reason: args.reason ?? null,
    applyImmediately: args.applyImmediately ?? false,
    stopWindow: args.stopWindow,
    manual: isPersonEdit(args.manual, args.actor),
    letsGo: args.letsGo,
    sbSd: sbSdWrite != null && isSbSdCampaign(existing.adGroup?.campaign),
  }, local) as Queued | NotQueued // no compare-and-set here: a row, or a throw
  if (notQueued(queued)) return queued.refused
  const outboundQueueId = queued.id
  const actionLogId = await writeAdvertisingActionLog({
    changeSetId: args.changeSetId ?? null,
    actor: args.actor,
    actionType: 'AD_ENTITY_STATE_UPDATE',
    entityType: 'PRODUCT_AD',
    entityId: args.productAdId,
    payloadBefore: { status: existing.status },
    payloadAfter: { status: args.status },
    outboundQueueId,
  })
  await enqueueBullMQJob(queued, 'AD_ENTITY_STATE_UPDATE')
  return { ok: true, outboundQueueId, bidHistoryIds: [], actionLogId, error: null, stopUntil: queued.stopUntil }
}

export interface AdTargetPatch {
  bidCents?: number
  status?: 'ENABLED' | 'PAUSED' | 'ARCHIVED'
}

/**
 * Negative Targeting (2026-10-11) — the hold written with no status change (waste/hold.ts), Nexus only, with its history
 * row: `keepPaused` on a target already paused (a fresh hold, or a new end date on the one that holds), or a person's
 * release that leaves it paused. Null when there is no such write (the caller answers "no changes").
 */
async function holdWithoutStatusChange(
  args: { adTargetId: string; actor: AdsActor; changeSetId?: string | null; reason?: string | null; keepPaused?: KeepPausedAsk | null; patch: AdTargetPatch },
  status: unknown, hold: HoldColumns, releasing: boolean,
): Promise<MutationOutcome | null> {
  const done = (actionLogId: string | null): MutationOutcome => ({ ok: true, outboundQueueId: null, bidHistoryIds: [], actionLogId, error: null })
  if (args.keepPaused && String(status) === 'PAUSED') {
    const fresh = !holdActive(hold)
    const until = args.keepPaused.until ?? null
    if (!fresh && (hold.keptPausedUntil?.getTime() ?? null) === (until?.getTime() ?? null)) return null
    const after: HoldColumns = fresh ? holdData(args.actor, args.keepPaused) : { ...hold, keptPausedUntil: until }
    await prisma.adTarget.update({ where: { id: args.adTargetId }, data: after })
    return done(await recordHoldChange({ targetId: args.adTargetId, action: HOLD_ACTIONS.kept, actor: args.actor, before: hold, after, changeSetId: args.changeSetId, why: args.keepPaused.reason ?? args.reason }))
  }
  if (releasing && holdActive(hold)) {
    await prisma.adTarget.update({ where: { id: args.adTargetId }, data: NO_HOLD })
    await resolveTurnedOn(args.adTargetId) // review M3 — released: its open turn-on drift row closes
    return done(await recordHoldChange({ targetId: args.adTargetId, action: HOLD_ACTIONS.released, actor: args.actor, before: hold, after: null, changeSetId: args.changeSetId, why: args.reason }))
  }
  return null
}

export async function updateAdTargetWithSync(args: {
  adTargetId: string
  patch: AdTargetPatch
  /** ADX A2 — the measurement behind this write; threaded to AdvertisingActionLog.evidence. */
  evidence?: AdWriteEvidence | null
  actor: AdsActor
  reason?: string | null
  applyImmediately?: boolean
  /** The person's 20 seconds to stop it (stop-window.ts). Honoured for a person's own change only; a stop goes at once. */
  stopWindow?: StopWindow
  force?: boolean // NP — bypass the change-clamp + 5¢ floor for deliberate bid suppression/restore
  forceResync?: boolean // WC — push to Amazon even if the local value is unchanged (one-time re-sync of stale Amazon state)
  /** AX-IE.6 — tag this write as part of a revertible change set. */
  changeSetId?: string | null
  /**
   * NEG.3 — override the ledger's actionType.
   *
   * `actionType` is hard-coded to `syncType` here, so an archive and a bid change are the same
   * row in `AdvertisingActionLog` and a retirement is indistinguishable from any other state
   * update. Defaulted to the existing behaviour, so every other caller is byte-identical; the
   * retire path passes `retire_negative` so NEG.8 has something to filter on.
   */
  actionType?: string | null
  /** 1e — a person's own edit from a screen (see isPersonEdit). Set only by the routes. */
  manual?: boolean
  /**
   * 1e — an Undo (rollback.service.ts): a person's click, but it puts an old value back rather than choosing a new
   * bid, so it does not replace the no-pause floor's memory; reverseOne puts the memory back from the action log.
   */
  reversal?: boolean
  /** CM-10 — a person's edit from a screen: ask the write gate before writing (gateRefusedNow). */
  askGate?: boolean
  /** BID BRAIN pre-go-live — with askGate: a retry already refused today is refused the same, without a second refusal record. */
  quietRefusal?: boolean
  /** 3A — the person's "Send anyway" past his own limits (honoured only for a person's own write). */
  confirmOwnLimits?: boolean
  /** AA-W2-12 — a deliberate pause or archive (pause-ads, archive-ads): the halt does not hold it (isLetGoWrite). Unlike `force`, nothing else is skipped. */
  letsGo?: boolean
  /**
   * D4 — a stop (bulk-ad-bid-change's stop row): a LOWERING to the ads strategy's stop bid, the Owner's temporary stop
   * (low bids, never a pause). Not a step of the bid's pace: the largest change per action does not clamp it, and the
   * gate judges it as the lowering-only stop it is (isSuppressionWrite: the lowest bid does not bind it, as it does
   * not bind a floor). Never a raise: a stop that does not lower the bid is refused. Unlike `force`, nothing else is
   * skipped (the orphan mark, the 5¢ floor, a person's floor memory).
   */
  stop?: boolean
  /**
   * W4-11 — a Claude request: a Sponsored Brands or Display keyword's or target's bid and on/off state, and the retire
   * of an SB negative keyword or SD negative product target, are sent to their own endpoints (see adProductRefused).
   * Absent: Sponsored Products only, as before.
   */
  allowSbSd?: boolean
  /**
   * Negative Targeting (2026-10-11) — KEEP it paused (waste/hold.ts): with a PAUSED status patch, the hold is written with
   * the pause (by this actor, until `until` — null: always — and why). A target already paused gets the hold alone, a
   * Nexus-only write. From then on no automatic writer may switch it back on (the lock below).
   */
  keepPaused?: KeepPausedAsk | null
  /**
   * Negative Targeting (2026-10-11) — a PERSON's explicit release of a kept-paused target (waste/hold.ts): lets a turn-on
   * pass the lock and ends the hold; with no status change (it stays paused) it ends the hold alone. Honoured only for a
   * person (isPersonEdit); anyone else's is refused by the lock as any turn-on.
   */
  releaseKeptPaused?: boolean
  /** An engine's one-off change (a price that moved): it changes the normal bid, as a person's does (goesToMemory, setsNormalBid). */
  asNormalBid?: boolean
  /** What this write is to a stop's low bids (EnqueueArgs.lowBid). Set by ads-bid-suppression.service.ts and its engines, and by a "Take back" after an hour (rollback.service.ts). */
  lowBid?: LowBidWrite | null
  /** The bid brain ends what it had lowered itself: the bid from before (normal-bid.ts endsBrainFloor). */
  backTo?: number | null
  /** The bid brain lowers it for a stop of its own (stop-writes-count.ts); only with `force`. */
  asStop?: boolean
  /** The bid memory saved in the SAME write as the bid, so no crash or concurrent settle can leave one without the other. */
  remember?: BidMemoryToSave | null
  /** Editing correctness (group 3) — the values this write is judged against (see updateCampaignWithSync `expected`). */
  expected?: ExpectedValues | null
  /** Saved in the SAME transaction as the bid, and only with it: what must never be true without it (waiting-acts.ts). */
  alongside?: ((tx: Tx) => Promise<void>) | null
}): Promise<MutationOutcome> {
  const person = isPersonEdit(args.manual, args.actor)
  const existing = await prisma.adTarget.findUnique({
    where: { id: args.adTargetId },
    select: {
      id: true,
      ...HOLD_SELECT, // Negative Targeting — the kept-paused hold (the lock below)
      expressionValue: true,
      externalTargetId: true,
      bidCents: true,
      suppressedFromBidCents: true, // 1e (CM-9)
      baseBidFromCents: true,
      status: true,
      orphanedAt: true,
      orphanReason: true, // WF.1 — needed to tell a real orphan from a routing artefact
      kind: true,
      isNegative: true,   // NEG.3 — the third routing axis; a negative's id is not a /sp/keywords id
      negativeLevel: true,
      adGroup: {
        select: { id: true, bidsSuppressedAt: true, bidsSuppressedBy: true, campaign: { select: { id: true, marketplace: true, dynamicBidding: true, name: true, adProduct: true, type: true, costType: true, bidsSuppressedAt: true, bidsSuppressedBy: true, ...BOUNDS_SELECT } } },
      },
    },
  })
  if (!existing) {
    return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'not_found' }
  }
  // Editing correctness (group 3) — see `expected` (updateCampaignWithSync): before anything is judged, asked or written.
  const seen = args.patch.bidCents == null ? undefined : mustBe('AD_TARGET', args.adTargetId, 'bid') // a yes: from the value the page showed, or not at all
  if (seen !== undefined) args = { ...args, expected: { ...args.expected, bidCents: seen } }
  const movedNow = movedField(args.expected, existing)
  if (movedNow) return changedSinceOutcome(movedNow, (existing as Record<string, unknown>)[movedNow], args.expected![movedNow])
  // 6a — see adProductRefused. Before the orphan check below, which may itself clear a mark (a local write), and
  // before anything is queued: an SB keyword sent to /sp/keywords comes back "not found" and would be marked orphaned.
  // W4-11 — the write, described from the patch, for a caller that may change SB/SD (the worker routes it to their endpoints).
  const sbSdWrite: AdWrite | null = args.allowSbSd === true
    ? {
        entity: 'AD_TARGET',
        fields: [args.patch.bidCents != null ? 'bid' : null, args.patch.status ? 'status' : null],
        toStatus: args.patch.status ?? null, kind: existing.kind, isNegative: existing.isNegative, negativeLevel: existing.negativeLevel,
      }
    : null
  const notSp = adProductRefused('AD_TARGET', args.adTargetId, args.actor, existing.adGroup?.campaign, sbSdWrite)
  if (notSp) return notSp

  // Negative Targeting (PLAN D2) — THE kept-paused lock, in this one place every target write passes (waste/hold.ts): a
  // write that switches a held target back on is refused for every writer but a person who releases it in so many words,
  // and recorded like a gate refusal. Before anything else is judged, queued or written.
  const hold: HoldColumns = { keptPausedAt: existing.keptPausedAt, keptPausedBy: existing.keptPausedBy, keptPausedUntil: existing.keptPausedUntil, keptPausedReason: existing.keptPausedReason }
  const lockArgs = { hold, isNegative: existing.isNegative, fromStatus: existing.status, toStatus: args.patch.status, person, release: args.releaseKeptPaused === true, actor: args.actor }
  if (keptPausedRefusal(lockArgs)) {
    // The refusal in plain words (review M8): the holder's and the writer's names, Rome time, no ids.
    const names = await actorNames([hold.keptPausedBy, args.actor])
    const locked = keptPausedRefusal({ ...lockArgs, names })!
    if (!args.quietRefusal) await logKeptPausedRefusal({ marketplace: existing.adGroup?.campaign?.marketplace, campaignId: existing.adGroup?.campaign?.id, targetId: args.adTargetId, actor: args.actor, changeSetId: args.changeSetId }, locked)
    const h = holdOf(hold)!
    return {
      ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: locked,
      keptPaused: { by: h.by, byName: holderWords(h.by, names, person ? args.actor : null), at: h.at.toISOString(), until: h.until?.toISOString() ?? null, reason: h.reason, needsRelease: true },
    }
  }
  if (args.keepPaused && (args.patch.status !== 'PAUSED' || existing.isNegative)) {
    return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: existing.isNegative ? 'keep_paused_not_for_a_negative' : 'keep_paused_needs_a_pause' }
  }
  // Released by a person: the turn-on (or the release alone) ends the hold.
  const releasing = person && args.releaseKeptPaused === true && hold.keptPausedAt != null && args.patch.status !== 'PAUSED'

  // AX2.0 — Amazon has already told us this target does not exist. Enqueueing
  // again just recreates the dead write: this is the loop that produced 662
  // dead-lettered rows from 23 targets, ~23/day for 26 days. Refuse at the
  // chokepoint so EVERY caller (rank-defend, dayparting, bulk, manual) is
  // covered, and no queue row or Amazon call is generated.
  //
  // `force` is the deliberate operator override — a repair path may push to
  // re-test whether the entity is back, and a success clears orphanedAt.
  if (existing.orphanedAt && !args.force) {
    // WF.1 — but first: is the mark self-contradictory? An AUTO/PRODUCT target orphaned for a
    // missing KEYWORD (or the reverse) records our old routing fault, not Amazon's inventory, and
    // such a mark can never clear itself — it blocks the very write whose success would remove it.
    // Withdraw the unsupported conclusion and let this write go to the now-correct endpoint; if
    // the entity really is gone, the worker re-orphans it with an accurate reason.
    if (isContradictoryOrphan(existing.orphanReason, existing.kind, existing.isNegative)) {
      await prisma.adTarget.update({ where: { id: args.adTargetId }, data: { orphanedAt: null, orphanReason: null } })
      logger.info('[ads-mutation] cleared a self-contradictory orphan mark — re-testing against Amazon', {
        adTargetId: args.adTargetId, kind: existing.kind, was: existing.orphanReason,
      })
    } else {
      return {
        ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null,
        error: 'entity_orphaned',
      }
    }
  }

  // W1-5 — the ads strategy's bid limits for this target's ad group (the safer value across its products), read once
  // for the step clamp and the bounds below. One indexed read when the market's strategy sets no bid field.
  const campaignOfTarget = existing.adGroup?.campaign
  const strategy: StrategyBidLimits = args.patch.bidCents != null && campaignOfTarget
    ? await bidLimitsFor({ marketplace: campaignOfTarget.marketplace, adGroupId: existing.adGroup!.id, campaignId: campaignOfTarget.id })
    : NO_LIMITS
  const sources: WriteSources = {}
  const warnings: string[] = []
  // D4 — a stop only lowers (see `stop`); a lowering-only forced write at the gate.
  const stop = args.stop === true && args.patch.bidCents != null
  if (stop && !(args.patch.bidCents! < existing.bidCents)) {
    return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: `a stop only lowers a bid: ${args.patch.bidCents}¢ is not below ${existing.bidCents}¢` }
  }
  const forcedLowering = args.force === true || stop

  if (givesBack(args.lowBid) && [existing.adGroup, campaignOfTarget].some((m) => m?.bidsSuppressedAt != null)) return STOPPED_AGAIN
  // A stop holds it low: the bid is the normal bid, for when the stop ends (goesToMemory).
  const keeps = await goesToMemory({ ...args, person }, existing, args.patch.bidCents, [existing.adGroup, campaignOfTarget], campaignOfTarget)
  // What a step is measured from. A bid that is the normal bid from now on is a step of the NORMAL bid: measured from the
  // stop's 2¢, 42¢ was cut to 5¢, went into the memory and stayed (stepFrom).
  const from = stepFrom(args, person, existing)

  // Apex A.2a — clamp the requested bid to the campaign's max-change-% guardrail
  // (when set). Caps how far a single bid move can swing from the current bid, so a
  // runaway rule can't 10× a bid in one step.
  // Applied before the diff so the audit trail records the clamped value.
  // 1e (CM-19) — not to a person's own edit: it rewrote his bid without a word, and a
  // brake may stop automation, not second-guess his click. Engines and rules keep it.
  // W1-5 — the largest change is the LOWER of the campaign's and the ads strategy's (stepClamp, the same arithmetic as
  // Claude's preview, ads-change-kit.ts); a bid asked for inside the strategy band stays inside it. A person's own edit
  // past the strategy's largest change is sent, with a warning (never rewritten, never held for a confirmation). W4-4 — a
  // Claude request a person approved carries his mark (approvedRun) and goes the same way: the card warned him first.
  let stepped: MutationOutcome['stepped']
  if (!args.force && !stop && args.patch.bidCents != null && from > 0) {
    if (!person) {
      const step = stepClamp(from, args.patch.bidCents, campaignOfTarget?.dynamicBidding, strategy)
      if (step.by === 'strategy' && step.cents !== args.patch.bidCents) Object.assign(sources, limitSources({ ...NO_LIMITS, maxChangePct: strategy.maxChangePct }))
      if (step.bandHeld) Object.assign(sources, limitSources({ ...NO_LIMITS, [step.bandHeld.side === 'max' ? 'maxBidCents' : 'minBidCents']: step.bandHeld.limit }))
      if (step.cents !== args.patch.bidCents) stepped = { wantedCents: args.patch.bidCents, bidCents: step.cents }
      args.patch.bidCents = step.cents
      // The hour's baseline that moves with it is a normal bid too, and takes the same step from its own value.
      if (setsNormalBid(args, person) && args.remember?.baseBidFromCents != null && existing.baseBidFromCents) {
        args.remember = { ...args.remember, baseBidFromCents: stepClamp(existing.baseBidFromCents, args.remember.baseBidFromCents, campaignOfTarget?.dynamicBidding, strategy).cents }
      }
    } else {
      const step = stepClamp(from, args.patch.bidCents, campaignOfTarget?.dynamicBidding, { ...NO_LIMITS, maxChangePct: strategy.maxChangePct })
      if (step.cents !== args.patch.bidCents) {
        const pct = Math.round((Math.abs(args.patch.bidCents - from) / from) * 100)
        const words = step.by === 'strategy' ? `${strategy.maxChangePct!.value} % (${strategyWords(strategy.maxChangePct!.source)})` : `${step.pct} % of this campaign`
        warnings.push(`a ${pct} % change (${from}¢ → ${args.patch.bidCents}¢) is more than the largest bid change ${words}; sent, because a person made or approved it`)
      }
    }
  }

  if (!keeps && await raisesInAStop({ ...args, person }, existing.bidCents, args.patch.bidCents, [existing.adGroup, campaignOfTarget], campaignOfTarget)) return STOP_IS_ON
  const kept = keeps ? args.patch.bidCents! : null, onlyNormal = kept == null && becomesNormal(args, person, existing, args.patch.bidCents)
  const changes: FieldChange[] = []
  let syncType: AdSyncType = 'AD_BID_UPDATE'
  if (kept == null && args.patch.bidCents != null && (args.forceResync || args.patch.bidCents !== existing.bidCents)) {
    changes.push({
      field: 'bid',
      oldValue: String(existing.bidCents),
      newValue: String(args.patch.bidCents),
    })
    syncType = 'AD_BID_UPDATE'
  }
  if (args.patch.status && args.patch.status !== existing.status) {
    changes.push({
      field: 'status',
      oldValue: existing.status,
      newValue: args.patch.status,
    })
    syncType = 'AD_ENTITY_STATE_UPDATE'
  }
  if (changes.length === 0 && kept == null && !onlyNormal) {
    // 1e (CM-9) — see keepPersonBidThroughRestore: a person confirming the bid the floor holds keeps it.
    await keepPersonBidThroughRestore('AD_TARGET', args.adTargetId, person && !args.reversal, args.patch.bidCents, existing.suppressedFromBidCents)
    // Negative Targeting — a hold on a target already paused, or a person's release that leaves it paused: Nexus only.
    const holdOnly = await holdWithoutStatusChange(args, existing.status, hold, releasing)
    if (holdOnly) return holdOnly
    if (person && existing.baseBidFromCents != null && args.patch.bidCents === existing.baseBidFromCents) return alreadyNormal('AD_TARGET', args.adTargetId, existing.baseBidFromCents, args.actor)
    return { ok: true, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'no_changes' }
  }
  // 1e (CM-19) — a person's floor is Amazon's own minimum in the market (bidFloorRefusal); an engine's stays 5¢.
  const belowFloor = !args.force && args.patch.bidCents != null
    ? bidFloorRefusal(args.patch.bidCents, person, existing.adGroup?.campaign?.marketplace, 'bid', existing.adGroup?.campaign)
    : null
  if (belowFloor) {
    return {
      ok: false,
      outboundQueueId: null,
      bidHistoryIds: [],
      actionLogId: null,
      error: belowFloor,
    }
  }
  // 4k — see boundsRefused. After the change clamp, so the bid judged is the bid that would be written.
  // 3A — see updateCampaignWithSync.
  const confirmOwnLimits = person && args.confirmOwnLimits === true
  const past: OwnLimit[] = []
  // W1-5 — with the ads strategy band read above (one of his own limits: a person confirms past it, 3A).
  if (kept != null || onlyNormal || changes.some((c) => c.field === 'bid')) {
    const refused = await boundsRefused({
      entity: 'AD_TARGET', entityId: args.adTargetId, campaign: existing.adGroup?.campaign, field: 'bid',
      intendedValueCents: args.patch.bidCents as number, isSuppression: isSuppressionWrite(forcedLowering, changes),
      person, confirmOwnLimits, past, adGroupId: existing.adGroup?.id ?? null, strategy,
    })
    if (refused) return refused
  }
  if ((kept != null || onlyNormal) && changes.length === 0) {
    const evidence = withStrategyEvidence(withSentPast(args.evidence, past, args.actor), sources, warnings)
    const out = onlyNormal ? await saveNormal('AD_TARGET', args, existing, evidence) : await keepForAfterStop('AD_TARGET', args, existing, existing.bidCents, kept!, campaignOfTarget?.id ?? null, evidence)
    // Negative Targeting — a hold on a target already paused, or a person's release that leaves it paused: Nexus only.
    await holdWithoutStatusChange(args, existing.status, hold, releasing)
    return { ...out, ...(warnings.length ? { warnings } : {}), ...(stepped ? { stepped } : {}) }
  }
  const atDispatch = await gateRefusedNow({
    askGate: args.askGate, quietRefusal: args.quietRefusal, actor: args.actor, entity: 'AD_TARGET', entityId: args.adTargetId,
    campaignId: existing.adGroup?.campaign?.id, marketplace: existing.adGroup?.campaign?.marketplace, changes, force: forcedLowering,
    manual: args.manual, confirmOwnLimits, past, adGroupId: existing.adGroup?.id ?? null, write: sbSdWrite, letsGo: args.letsGo,
    // AB-5 — a negative's status is its retire (the negatives lever), as the worker tells the gate at dispatch.
    negative: existing.isNegative === true, endsFloor: args.actor === BID_BRAIN_ACTOR && endsBrainFloor(args, args.patch.bidCents),
  })
  if (atDispatch) return atDispatch

  // 1e (CM-9) — a person's bid on a target the no-pause floor holds is the bid the restore puts back. The memory it
  // replaces is kept in the action log (both payloads), so an Undo of this edit puts the memory back too.
  const replacesMemory = (kept != null || (setsNormalBid(args, person) && !args.reversal && (!args.force || args.asNormalBid === true) && existing.suppressedFromBidCents != null)) && args.patch.bidCents != null
    && existing.suppressedFromBidCents !== args.patch.bidCents
  const notes = args.patch.bidCents != null && kept == null && notesNormalBid(args, person), lowNow = notes ? lowNowOf(existing) : {}
  const payloadBefore = {
    bidCents: existing.bidCents,
    status: existing.status,
    ...(replacesMemory ? { suppressedFromBidCents: existing.suppressedFromBidCents ?? existing.bidCents } : {}),
    ...(notes ? { normalBidCents: existing.baseBidFromCents } : {}),
  }

  const data: Record<string, unknown> = {}
  if (kept == null && args.patch.bidCents != null) data.bidCents = args.patch.bidCents
  if (args.patch.status) data.status = args.patch.status
  if (replacesMemory) data.suppressedFromBidCents = args.patch.bidCents
  Object.assign(data, newBaseline(setsNormalBid(args, person), args, args.patch.bidCents, existing.baseBidFromCents), memoryToSave(args, person, existing.bidCents, args.patch.bidCents, existing.suppressedFromBidCents))
  // Negative Targeting — the hold is written with the pause it keeps (fresh: this pause is the one that keeps it, so its
  // Undo releases it — also over a hold Amazon's turn-on left standing); a release ends it.
  const keeping = args.keepPaused && args.patch.status === 'PAUSED' ? holdData(args.actor, args.keepPaused) : null
  if (keeping) Object.assign(data, keeping)
  if (releasing) Object.assign(data, NO_HOLD)
  // Editing correctness (group 3) — compare-and-set when the caller named what it expects (see updateCampaignWithSync). `atStop` as in updateAdGroupWithSync.
  const atStop = args.lowBid === 'stop' || (kept != null && !isHeldLow(existing)), noStop = goesNow({ ...args, person }, existing.bidCents, args.patch.bidCents, [existing.adGroup, campaignOfTarget])
  const write: LocalWrite = async (tx) => {
    if (args.expected || atStop || noStop) return (await tx.adTarget.updateMany({ where: { id: args.adTargetId, ...(args.expected ? casWhere(args.expected, existing) : {}), ...(atStop ? { adGroup: STILL_STOPPED } : noStop ? { NOT: { adGroup: stoppedFor(args) } } : {}) }, data })).count > 0
    await tx.adTarget.update({ where: { id: args.adTargetId }, data })
    return true
  }
  const local: LocalWrite = async (tx) => { const saved = await write(tx); if (saved) await args.alongside?.(tx); return saved }

  const queued = await enqueueOutbound({
    entityType: 'AD_TARGET',
    entityId: args.adTargetId,
    externalId: existing.externalTargetId,
    syncType,
    marketplace: existing.adGroup?.campaign?.marketplace ?? null,
    fieldChanges: changes,
    actor: args.actor,
    reason: args.reason ?? null,
    applyImmediately: args.applyImmediately ?? false,
    stopWindow: args.stopWindow,
    reversal: args.reversal,
    remembered: memoryMoves(args, existing, data, setsNormalBid(args, person) ? args.patch.bidCents : null),
    // D4 — a stop rides the queue row's lowering-only mark, so the worker's gate judges it as one (isSuppressionWrite).
    force: forcedLowering,
    lowBid: args.lowBid, backTo: args.backTo,
    releasedHold: releasing ? hold : null,
    manual: person,
    confirmOwnLimits,
    letsGo: args.letsGo,
    sbSd: sbSdWrite != null && isSbSdCampaign(existing.adGroup?.campaign),
  }, local)
  if (notQueued(queued)) return queued.refused
  if (queued == null && noStop && (await prisma.adTarget.count({ where: { id: args.adTargetId, adGroup: stoppedFor(args) } })) > 0) return args.reversal ? STOPPED_AGAIN : updateAdTargetWithSync(args) // it waits now
  if (queued == null && !args.expected) return STOP_IS_OVER
  if (queued == null) {
    const now = await prisma.adTarget.findUnique({ where: { id: args.adTargetId } })
    const moved = now && movedField(args.expected, now)
    if (!moved && atStop) return STOP_IS_OVER
    const field = moved ?? Object.keys(args.expected!)[0]!
    return changedSinceOutcome(field, (now as Record<string, unknown> | null)?.[field], args.expected![field])
  }

  const outboundQueueId = queued.id
  const bidHistoryIds = await writeBidHistory({
    entityType: 'AD_TARGET',
    entityId: args.adTargetId,
    campaignId: existing.adGroup?.campaign?.id ?? null,
    fieldChanges: changes,
    actor: args.actor,
    reason: args.reason ?? null,
  })

  const payloadAfter = {
    ...payloadBefore,
    ...(kept == null && args.patch.bidCents != null ? { bidCents: args.patch.bidCents } : {}),
    ...(args.patch.status ? { status: args.patch.status } : {}),
    ...(replacesMemory ? { suppressedFromBidCents: args.patch.bidCents } : {}),
    ...(notes ? { normalBidCents: data.baseBidFromCents ?? existing.baseBidFromCents } : {}),
    ...(args.lowBid === 'back' ? { gaveBack: true } : {}), // no Undo of it alone (rollback.service.ts isGiveBackLog)
    ...stopBidNote({ lowBid: args.lowBid, asStop: args.asStop === true && args.force === true, from: existing.bidCents, to: args.patch.bidCents, remembered: existing.suppressedFromBidCents ?? args.backTo }), // what the brake counts
    // Negative Targeting — this pause set the hold: an Undo of it releases the hold (rollback.service.ts reverseOne).
    ...(keeping ? { keptPaused: true } : {}),
  }
  const actionLogId = await writeAdvertisingActionLog({
    changeSetId: args.changeSetId ?? null,
    actor: args.actor,
    actionType: args.actionType ?? syncType,
    entityType: 'AD_TARGET',
    evidence: withStrategyEvidence(withSentPast(args.evidence, past, args.actor), sources, warnings),
    entityId: args.adTargetId,
    payloadBefore: { ...payloadBefore, ...lowNow },
    payloadAfter,
    outboundQueueId,
  })
  // Negative Targeting — the hold's own history row (kept / released), on the same change set.
  if (keeping) await recordHoldChange({ targetId: args.adTargetId, action: HOLD_ACTIONS.kept, actor: args.actor, before: hold, after: keeping, changeSetId: args.changeSetId, why: args.keepPaused?.reason ?? args.reason })
  if (releasing) await recordHoldChange({ targetId: args.adTargetId, action: HOLD_ACTIONS.released, actor: args.actor, before: hold, after: null, changeSetId: args.changeSetId, why: args.reason })
  // Review M3 — a person decided (paused it again with a hold, or released it): its open turn-on drift row closes.
  if (keeping || releasing) await resolveTurnedOn(args.adTargetId)

  // BID BRAIN BB-6 — a person's bid (or a request a person approved) on a campaign the brain owns becomes its hold; a
  // hand-back ends it. Inert unless the brain owns the campaign; never fails this write.
  if (kept == null && args.patch.bidCents != null && person) {
    const { recordBrainHold } = await import('./bid-brain/brain-holds.js')
    await recordBrainHold({ campaignId: existing.adGroup?.campaign?.id, targetId: args.adTargetId, actor: args.actor, manual: person, changeSetId: args.changeSetId ?? null, handBack: args.evidence?.handBack === 'auto-bid', reason: args.reason ?? null, queueId: outboundQueueId })
  }

  await enqueueBullMQJob(queued, syncType)
  return { ok: true, outboundQueueId, bidHistoryIds, actionLogId, error: null, stopUntil: queued.stopUntil, ...(warnings.length ? { warnings } : {}), ...(stepped ? { stepped } : {}), ...(kept != null ? { keptForAfterStop: { bidCents: kept, nowCents: existing.bidCents } } : {}) }
}

/**
 * A bid that stays in Nexus (a stop holds the row low, or this number is in force already) and its line, in one piece. Inside of a person's press it carries
 * the press and hears of its "Stop" as a line of the queue does: "Stop" means that nothing of the press stands (stop-writes.ts). Null: the row moved meanwhile.
 */
async function saveInNexus(save: (tx: Tx) => Promise<{ count: number }>, alongside: ((tx: Tx) => Promise<void>) | null | undefined, line: Parameters<typeof writeAdvertisingActionLog>[0]): Promise<{ id: string } | { refused: MutationOutcome } | null> {
  const press = personsWindow()?.press
  if (press?.stopped) return pressStopped(press)
  try {
    return await prisma.$transaction(async (tx) => {
      if (press) await stillOpen(tx, press)
      if (!(await save(tx)).count) return null
      await alongside?.(tx)
      return { id: await writeAdvertisingActionLog(press ? { ...line, evidence: { ...(line.evidence ?? {}), press: press.id } } : line, tx) }
    })
  } catch (err) {
    if (err instanceof PressStopped) return pressStopped(press!)
    throw err
  }
}

/**
 * The normal bid of a row a stop holds low, set and kept (goesToMemory): Nexus only. No queue row and no bid history (the
 * bid at Amazon did not move); the action log keeps both memories, marked as never sent, so the change is listed and an
 * Undo puts the memory back.
 */
async function keepForAfterStop(
  entity: 'AD_GROUP' | 'AD_TARGET',
  args: { actor: AdsActor; changeSetId?: string | null; expected?: ExpectedValues | null; alongside?: ((tx: Tx) => Promise<void>) | null },
  row: { id: string; status: unknown; suppressedFromBidCents: number | null; baseBidFromCents: number | null },
  nowCents: number, bidCents: number, campaignId: string | null, evidence: AdWriteEvidence | null,
): Promise<MutationOutcome> {
  const kept = { bidCents, nowCents }
  // The same number once more: nothing to do, unless the memory still reads a wish of it that was refused. Then this is a new one.
  if (row.suppressedFromBidCents === bidCents && (row.baseBidFromCents ?? bidCents) === bidCents && !(await (await import('./refused-wish.js')).isFallenWish(entity, row.id))) {
    return { ok: true, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'no_changes', keptForAfterStop: kept }
  }
  const data = { suppressedFromBidCents: bidCents, ...(row.baseBidFromCents != null ? { baseBidFromCents: bidCents } : {}) }
  // On the memory this was decided on: a stop that ended meanwhile gave the bid back, and this one goes the ordinary way. A bid that the stop had left as it
  // was has nothing on its row that says so: there the stop itself is asked for.
  const where = { id: row.id, suppressedFromBidCents: row.suppressedFromBidCents }, left = !isHeldLow({ ...row, bidCents: nowCents })
  const save = async (db: Tx) => (entity === 'AD_GROUP'
    ? db.adGroup.updateMany({ where: { ...where, defaultBidCents: nowCents, ...(left ? STILL_STOPPED : {}) }, data })
    : db.adTarget.updateMany({ where: { ...where, bidCents: nowCents, ...(left ? { adGroup: STILL_STOPPED } : {}) }, data }))
  const column = entity === 'AD_GROUP' ? 'defaultBidCents' : 'bidCents'
  const memory = (cents: number | null, base: number | null) => ({ [column]: nowCents, status: row.status, suppressedFromBidCents: cents, ...(row.baseBidFromCents != null ? { baseBidFromCents: base } : {}) })
  const saved = await saveInNexus(save, args.alongside, {
    changeSetId: args.changeSetId ?? null, actor: args.actor, actionType: 'AD_BID_UPDATE', entityType: entity, entityId: row.id, evidence,
    payloadBefore: memory(row.suppressedFromBidCents ?? nowCents, row.baseBidFromCents), payloadAfter: memory(bidCents, bidCents), // nothing remembered: the bid now is the one from before
    outboundQueueId: null, amazonResponseStatus: 'SKIPPED',
  })
  if (!saved) return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'The stop that held this bid low ended a moment ago. Nothing was written: set the bid again and it is sent at once.' }
  if ('refused' in saved) return saved.refused
  const actionLogId = saved.id
  logger.info('[ads-mutation] a bid set while a stop holds it low — kept for when the stop ends', { entity, id: row.id, campaignId, bidCents, nowCents, actor: args.actor })
  // The stop's own 2¢, set by hand: nothing waits for its end, it is the normal bid now.
  return { ok: true, outboundQueueId: null, bidHistoryIds: [], actionLogId, error: null, ...(bidCents === nowCents ? { becameNormal: { bidCents, wasCents: normalBidCents({ bidCents: nowCents, suppressedFromBidCents: row.suppressedFromBidCents, baseBidFromCents: row.baseBidFromCents }) } } : { keptForAfterStop: kept }) }
}

type BidRow = { id: string; status: unknown; bidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null }
/**
 * A person sets the very number that is in force already: an hour with bids of its own had made it (+20 % of 50¢ is 60¢), or a stop left its 2¢ there. It
 * was read as "no change", and when the hour was over the old bid came back.
 */
function becomesNormal(args: { actor: AdsActor; asNormalBid?: boolean; reversal?: boolean; force?: boolean; forceResync?: boolean; stop?: boolean; lowBid?: LowBidWrite | null }, person: boolean, row: BidRow, want: number | null | undefined): boolean {
  // The Keyword Tracker writes in the name of the person who said yes there, as their normal bid.
  const sets = person || (args.asNormalBid === true && args.actor.startsWith('user:'))
  return sets && want != null && want === row.bidCents && normalBidCents(row) !== want && !args.reversal && !args.force && !args.forceResync && !args.stop && !args.lowBid
}
/** "No changes", and why: a person who saw another number hears that it is so already, and who set it. */
async function alreadyNormal(entity: 'AD_GROUP' | 'AD_TARGET', id: string, bidCents: number, actor: AdsActor): Promise<MutationOutcome> {
  const { normalSetBy } = await import('./take-back-hour.js'), { whoSet } = await import('./who-set.js')
  let by: string | null = null
  for (const l of await prisma.advertisingActionLog.findMany({ where: { entityType: entity, entityId: id, actionType: 'AD_BID_UPDATE', rolledBackAt: null }, orderBy: { createdAt: 'desc' }, take: 20 })) if (await normalSetBy(l) === bidCents) { by = await whoSet(l.userId, actor); break }
  return { ok: true, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'no_changes', alreadyNormal: { bidCents, by } }
}
/**
 * It is the normal bid from now on, in Nexus only: Amazon has this number. The line of the change keeps both normal bids as every line of a person's bid
 * does, so "Take back" puts the old one back (take-back-hour.ts isNormalEdit).
 */
async function saveNormal(entity: 'AD_GROUP' | 'AD_TARGET', args: { actor: AdsActor; changeSetId?: string | null; expected?: ExpectedValues | null; alongside?: ((tx: Tx) => Promise<void>) | null }, row: BidRow, evidence: AdWriteEvidence | null): Promise<MutationOutcome> {
  const bidCents = row.bidCents, wasCents = normalBidCents(row), hour = row.baseBidFromCents != null, column = entity === 'AD_GROUP' ? 'defaultBidCents' : 'bidCents'
  const memory = { suppressedFromBidCents: row.suppressedFromBidCents, baseBidFromCents: row.baseBidFromCents }, where = { ...(args.expected ? casWhere(args.expected, { ...row, [column]: bidCents }) : {}), id: row.id, [column]: bidCents, ...memory }
  const data = { ...(hour ? { baseBidFromCents: bidCents } : {}), ...(row.suppressedFromBidCents != null ? { suppressedFromBidCents: bidCents } : {}) }
  const said = (normal: number | null) => ({ [column]: bidCents, status: row.status, normalBidCents: hour ? normal : null, ...(hour ? {} : { suppressedFromBidCents: normal }) })
  const saved = await saveInNexus(async (db) => (entity === 'AD_GROUP' ? db.adGroup.updateMany({ where, data }) : db.adTarget.updateMany({ where, data })), args.alongside, {
    changeSetId: args.changeSetId ?? null, actor: args.actor, actionType: 'AD_BID_UPDATE', entityType: entity, entityId: row.id, evidence,
    payloadBefore: { ...said(hour ? row.baseBidFromCents : row.suppressedFromBidCents), ...(hour ? {} : { lowNowCents: bidCents }) }, payloadAfter: said(bidCents), outboundQueueId: null, amazonResponseStatus: null,
  })
  if (!saved) {
    // Two people, or two tabs, set the same number in one moment: this one came second, and it is as they want it.
    const { bidNow, normalNow } = await import('./take-back-hour.js'), as = await bidNow(entity, row.id)
    if (as && as.bid === bidCents && normalNow(as) === bidCents) return alreadyNormal(entity, row.id, bidCents, args.actor)
    const now = entity === 'AD_GROUP' ? (await prisma.adGroup.findUnique({ where: { id: row.id }, select: { defaultBidCents: true } }))?.defaultBidCents : (await prisma.adTarget.findUnique({ where: { id: row.id }, select: { bidCents: true } }))?.bidCents
    return changedSinceOutcome(column, now, bidCents)
  }
  if ('refused' in saved) return saved.refused
  return { ok: true, outboundQueueId: null, bidHistoryIds: [], actionLogId: saved.id, error: null, becameNormal: { bidCents, wasCents } }
}

/**
 * Is this bid the row's normal bid from now on — a person's, or a one-off change that must not be lost (`asNormalBid`: a price
 * that moved, a bid set in the Keyword Tracker)? Then every memory of an older one follows it, also while a stop's bids are
 * still on their way back: the give-back that is asked again puts back this bid, not the one from before it.
 */
const setsNormalBid = (args: { asNormalBid?: boolean }, person: boolean): boolean => person || args.asNormalBid === true
/**
 * Does the line of this bid keep the normal bid from before beside the bid from before (`normalBidCents`; null: no hour with bids of its own was on)? Its
 * "Take back" puts both back (take-back-hour.ts). Not a stop's line, nor one that gives a bid back: those keep their memories themselves. But a "Take back"
 * after the hour, which gives the baseline back itself.
 */
const notesNormalBid = (args: { asNormalBid?: boolean; force?: boolean; reversal?: boolean; lowBid?: LowBidWrite | null }, person: boolean): boolean => setsNormalBid(args, person) && !args.force && (!args.lowBid || (args.reversal === true && args.lowBid === 'base-back'))
/** The bid stands low though no stop holds it (its way back was refused): the line says so, or its "Take back" would read the stop's 2 cents as a bid of somebody. */
const lowNowOf = (row: { bidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null }): { lowNowCents?: number } => (isHeldLow(row) ? { lowNowCents: row.bidCents } : {})
/**
 * The bid a step limit measures this write from: the bid in force — but the normal bid when that is what the write sets. So on
 * a row held low (the bid in force is a stop's), and in an hour with bids of its own (the bid in force is the hour's), unless
 * the caller moves the hour's bid and the baseline apart (`remember.baseBidFromCents`: a price that moved).
 */
function stepFrom(args: { asNormalBid?: boolean; reversal?: boolean; remember?: BidMemoryToSave | null }, person: boolean, row: { bidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null }): number {
  return setsNormalBid(args, person) && !args.reversal && (isHeldLow(row) || args.remember?.baseBidFromCents == null) ? normalBidCents(row) : row.bidCents
}
/** A normal bid set in an hour with a changed base bid (±%, a fixed bid): the hour's way back is that bid. The caller's own `remember` wins. */
function newBaseline(normal: boolean, args: { reversal?: boolean; force?: boolean }, want: number | null | undefined, base: number | null): { baseBidFromCents?: number } {
  return normal && !args.reversal && !args.force && want != null && base != null && want !== base ? { baseBidFromCents: want } : {}
}

// ── Bulk target bid update ─────────────────────────────────────────────

export interface BulkBidEntry {
  adTargetId: string
  bidCents: number
  /** W1-5 — the measurement and the sources behind this bid (an engine's proposal); kept on its action log row. */
  evidence?: AdWriteEvidence | null
  /** D4 — a stop: a lowering to the ads strategy's stop bid (updateAdTargetWithSync `stop`). */
  stop?: boolean
  /** The bid memory saved in the same write (updateAdTargetWithSync `remember`). */
  remember?: BidMemoryToSave
  /** The row as its writer read it: one that changed since is left alone (updateAdTargetWithSync `expected`). */
  expected?: ExpectedValues
}

export interface BulkBidOutcome {
  applied: number
  skipped: number
  failed: number
  outcomes: MutationOutcome[]
  chunks: number
}

// Amazon Ads bulk endpoints limit ~1k entities per call. We chunk
// here so a single operator action (e.g. "bid +20% on 4k keywords")
// translates into 4 sequential OutboundSyncQueue rows + 4 BullMQ
// jobs rather than a single oversized payload.
const AMAZON_BULK_CHUNK = 1000

export async function bulkUpdateAdTargetBids(args: {
  entries: BulkBidEntry[]
  actor: AdsActor
  reason?: string | null
  applyImmediately?: boolean
  /** The person's 20 seconds to stop it, for all lines the same: counted from the last one (person-window.ts). */
  stopWindow?: StopWindow
  /**
   * SG.10 (additive) — stamp every write in this batch with ONE change-set id, so the batch is
   * reversible as a unit: `AdvertisingActionLog.executionId` IS the change set, and
   * `rollbackByActionLogId` follows it to reverse all its siblings. Without it a bid batch is N
   * unrelated writes and an "Undo" offered on any one of them would silently revert 1 of N.
   * Omitted ⇒ previous behaviour exactly (each write its own set).
   */
  changeSetId?: string | null
  /** 1e — a person's own edit from a screen (see isPersonEdit). Set only by the bulk-bid route. */
  manual?: boolean
  /** 3A — ask the gate now (a person's bulk edit), and his "Send anyway" past his own limits. */
  askGate?: boolean
  confirmOwnLimits?: boolean
  /** W4-11 — a Claude request (bulk-ad-bid-change): SB/SD keyword and target bids too (updateAdTargetWithSync). */
  allowSbSd?: boolean
  /** An engine's one-off change: a bid a stop holds low changes its normal bid (updateAdTargetWithSync). */
  asNormalBid?: boolean
}): Promise<BulkBidOutcome> {
  // One press: without one around it (a route opens it), the bulk is its own.
  if (args.stopWindow === 'person' && !personsWindow()) return inPress(args, args.actor.startsWith('user:') ? args.actor : null, () => bulkUpdateAdTargetBids(args))
  const out: BulkBidOutcome = {
    applied: 0,
    skipped: 0,
    failed: 0,
    outcomes: [],
    chunks: 0,
  }
  for (let i = 0; i < args.entries.length; i += AMAZON_BULK_CHUNK) {
    const chunk = args.entries.slice(i, i + AMAZON_BULK_CHUNK)
    out.chunks += 1
    for (const entry of chunk) {
      // One bid that could not be saved never stops the rest: it is a failed one, and says so. Of a press that was stopped
      // meanwhile nothing more is even looked at.
      const open = personsWindow()?.press
      const outcome = open?.stopped ? pressStopped(open).refused : await orNotSent(updateAdTargetWithSync({
        adTargetId: entry.adTargetId,
        patch: { bidCents: entry.bidCents },
        actor: args.actor,
        reason: args.reason ?? null,
        applyImmediately: args.applyImmediately ?? false,
        stopWindow: args.stopWindow,
        changeSetId: args.changeSetId ?? null,
        manual: args.manual,
        askGate: args.askGate,
        confirmOwnLimits: args.confirmOwnLimits,
        ...(args.allowSbSd ? { allowSbSd: true } : {}),
        evidence: entry.evidence ?? null,
        ...(entry.stop ? { stop: true } : {}),
        ...(args.asNormalBid ? { asNormalBid: true } : {}),
        ...(entry.remember ? { remember: entry.remember } : {}),
        ...(entry.expected ? { expected: entry.expected } : {}),
      }))
      out.outcomes.push(outcome)
      if (outcome.ok && (outcome.outboundQueueId || outcome.becameNormal || (outcome.keptForAfterStop && outcome.error !== 'no_changes'))) out.applied += 1
      else if (outcome.ok) out.skipped += 1
      else out.failed += 1
    }
  }
  return out
}

/**
 * AX-IE.2 — portfolio update, on the same rails as every other ad write.
 *
 * Rides updateOutbound → ads-write-gate → the outbox exactly like campaigns do,
 * so the live-write gate, the grace window, the audit log and the rollback path
 * all apply unchanged. A portfolio moves budget, so it must not get a private
 * path around the gate.
 *
 * State is NOT writable here: Amazon marks it "(Informational only)" on its own
 * Portfolios sheet.
 */
export interface PortfolioPatch {
  name?: string
  budgetAmount?: number
  budgetCurrencyCode?: string
  budgetPolicy?: string
  startDate?: string | null
  endDate?: string | null
}

export async function updatePortfolioWithSync(args: {
  portfolioId: string
  patch: PortfolioPatch
  actor: AdsActor
  reason?: string | null
  applyImmediately?: boolean
  changeSetId?: string | null
  /**
   * ONE BRAIN AB-5 — ask the write gate before Nexus writes its copy (gateRefusedNow), with the portfolio named as the
   * worker names it at dispatch. Off unless a caller asks (none does yet): the bulk sheet keeps queue-then-dispatch.
   */
  askGate?: boolean
}): Promise<MutationOutcome> {
  const existing = await prisma.amazonAdsPortfolio.findUnique({ where: { id: args.portfolioId } })
  if (!existing) return { ok: false, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: 'portfolio_not_found' }

  const changes: FieldChange[] = []
  const data: Record<string, unknown> = {}
  // startDate/endDate are DateTime columns but the sheet carries YYYY-MM-DD.
  // Compare on the date part or every run reports a change it cannot settle.
  const str = (v: unknown): string | null =>
    v === null || v === undefined ? null
      : v instanceof Date ? v.toISOString().slice(0, 10)
        : String(v)
  const track = (field: string, oldValue: unknown, newValue: unknown, column: string): void => {
    if (newValue === undefined) return
    if (str(oldValue) === str(newValue)) return
    data[column] = newValue
    changes.push({ field, oldValue: str(oldValue), newValue: str(newValue) })
  }
  track('name', existing.name, args.patch.name, 'name')
  track('budgetAmount', existing.budgetAmount == null ? null : Number(existing.budgetAmount), args.patch.budgetAmount, 'budgetAmount')
  track('budgetCurrencyCode', existing.budgetCurrencyCode, args.patch.budgetCurrencyCode, 'budgetCurrencyCode')
  track('budgetPolicy', existing.budgetPolicy, args.patch.budgetPolicy, 'budgetPolicy')
  const asDate = (v: string | null | undefined): Date | undefined =>
    v === undefined ? undefined : v ? new Date(`${v}T00:00:00.000Z`) : undefined
  track('startDate', existing.startDate, asDate(args.patch.startDate), 'startDate')
  track('endDate', existing.endDate, asDate(args.patch.endDate), 'endDate')

  if (!changes.length) {
    return { ok: true, outboundQueueId: null, bidHistoryIds: [], actionLogId: null, error: null }
  }

  const payloadBefore = {
    name: existing.name,
    budgetAmount: existing.budgetAmount == null ? null : Number(existing.budgetAmount),
    budgetCurrencyCode: existing.budgetCurrencyCode,
    budgetPolicy: existing.budgetPolicy,
    startDate: existing.startDate,
    endDate: existing.endDate,
  }

  // The portfolio model carries profileId, not marketplace, and the worker
  // resolves the write gate + profile from marketplace. Look it up rather
  // than leaving it null, or the write is refused as unattributable.
  const marketplace = (await prisma.amazonAdsConnection.findFirst({
    where: { profileId: existing.profileId }, select: { marketplace: true },
  }))?.marketplace ?? null
  const atDispatch = await gateRefusedNow({
    askGate: args.askGate, actor: args.actor, entity: 'PORTFOLIO', entityId: existing.id, campaignId: undefined, marketplace, changes,
  })
  if (atDispatch) return atDispatch

  const local: LocalWrite = async (tx) => { await tx.amazonAdsPortfolio.update({ where: { id: existing.id }, data }); return true }
  const queued = await enqueueOutbound({
    entityType: 'PORTFOLIO',
    entityId: existing.id,
    externalId: existing.externalPortfolioId ?? null,
    syncType: 'AD_PORTFOLIO_UPDATE',
    marketplace,
    fieldChanges: changes,
    actor: args.actor,
    reason: args.reason ?? null,
    applyImmediately: args.applyImmediately === true,
  }, local) as Queued | NotQueued // no compare-and-set here: a row, or a throw
  if (notQueued(queued)) return queued.refused
  const outboundQueueId = queued.id

  const actionLogId = await writeAdvertisingActionLog({
    actor: args.actor,
    actionType: 'AD_PORTFOLIO_UPDATE',
    entityType: 'CAMPAIGN', // the audit table's enum has no PORTFOLIO member yet
    entityId: existing.id,
    payloadBefore,
    payloadAfter: { ...payloadBefore, ...data },
    outboundQueueId,
    changeSetId: args.changeSetId ?? null,
  })

  await enqueueBullMQJob(queued, 'AD_PORTFOLIO_UPDATE')
  return { ok: true, outboundQueueId, bidHistoryIds: [], actionLogId, error: null, stopUntil: queued.stopUntil }
}

/** Rows whose sending is the act itself (waiting-acts.ts). */
export const WAITING_ACTS: ReadonlySet<string> = new Set<AdSyncType>(['AD_PLACEMENT_UPDATE', 'AD_SUGGESTION_APPLY', 'AD_PRICE_SCALE', 'AD_BUDGET_BACK'])

// Stopping a queued write lives in a file of its own; every caller finds it here as before.
import { beforeTheUnsent } from './stop-writes.js'
export { cancelPendingMutation, cancelTogether, stopPress, tooLateToStop } from './stop-writes.js'
