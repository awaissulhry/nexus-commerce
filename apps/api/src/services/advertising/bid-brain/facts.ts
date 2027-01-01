/**
 * BID BRAIN BB-3 — from one market's rows to the facts `decide` takes (pure: the loaders read, this assembles).
 *
 *   pools      target → the same keyword text in the product's other campaigns → ad group → product family → market
 *              (category waits for a later step). A level holding exactly the same keywords as the one below it is
 *              left out, so a keyword is never shrunk toward itself.
 *   goal       the campaign's own target ACoS, else the ads strategy's target as written (ACoS or TACoS, and its band,
 *              BB-5), else the account default — the order every bid engine uses today (W0, Owner: the campaign's target
 *              wins); a TACoS target takes the family's 30-day Amazon sales against its ad sales
 *   limits     the strategy's lowest and highest bid and largest change, and the campaign's own bounds
 *   overrides  a stop floor (budget or a stop by Claude), or a keyword floored with its bid remembered → STOP; a retail-guard floor → STOCK (not buyable); a Min-bid
 *              window → MIN-BID HOUR; pinned bids, a person's bid of the last 60 days or a BidHold row → PIN; a HELD
 *              enrollment → a raise cap (BB-10 review)
 *   brakes     the engine posture stopped (kill switch, halt, dial OFF), data older than 48 hours, a paused campaign or
 *              ad group
 *   BB-8       the overrides from their sources too, so the brain can carry them out where it is the one bid writer:
 *              stock (every product of the ad group out of stock or without the Buy Box → STOCK not buyable at the
 *              stop bid; every product short of cover → STOCK, the goal bid × 0.5–1), the playbook (a campaign it
 *              built and has not started, or a slot its phase floors → PHASE; a playbook STOP → STOP), an auto-undo
 *              BidHold → AUTO-UNDO FREEZE (no raise) rather than a pin; a LAUNCH product's day of its ramp and the
 *              break-even ACoS of the ad group's products (goal.ts); and, when the last decision lowered the bid by an
 *              override, the bid before it (decide.ts `restore`)
 *   money      batch 2 fix — the money brain's brake where the product's budgets lever is PROPOSE or AUTO (money-brake.ts):
 *              hold_raises → a raise cap; cut_bids → MONEY (a step down a day); stop_weakest → STOP on its weakest
 *              campaigns (unless the Owner pins their bids), MONEY on the others
 *   share      Lane 5 — a keyword with a target top-of-search impression share (share-load.ts: keyword > campaign >
 *              product) carries it and its reading; every other keyword's facts are exactly as before
 *   keyword    KAPI-B — a person's own goal and max for one keyword and the Owner's lock of its bid (load.ts
 *              loadKeywordOwn): its own target ACoS is the goal, before a rule's GOAL directive and the campaign's or
 *              product's target (the aim as set: no phase moves it); its own max goes into the limits (decide.ts holds
 *              every layer under it); a LOCK of the bids lever naming the keyword or its ad group pins it (the brain leaves
 *              it; a stop still comes first). A keyword with none of them has exactly the facts it had before
 */
import type { LanesMemory } from './stop-recipe.js'
import type { TargetFacts, Overrides, DecisionLayer, GiveBack } from './decide.js'
import type { Directive, LaneDirective, LaneName } from './recipe.js'
import { NO_EVIDENCE, type Evidence, type PoolNode } from './estimator.js'
import { BRAIN_PHASES, type BrainPhase, type GoalInputs } from './goal.js'
import { hourWords, laneOf, planFacts, type PlanHour } from './plan-hour.js'
import { stackCeiling } from './recipe.js'
import { laneHeadroom } from '../rank-controller.js'
import { MAX_MIN_BID_ENTRIES_PER_DAY } from '../rank-write-projection.js'
import type { MoneyBrakeFact } from './money-brake.js'
import { applyIntradayAll, type IntradayRun } from './intraday.js'
import type { ShareFacts } from './share.js'

export interface CampaignRow {
  id: string
  status: string
  pinBids: boolean
  /** AB-2 — "hands off the placements" (Campaign.pinPlacement): only a stop and its end write a lane there. Absent: false. */
  pinPlacement?: boolean
  pinnedBy: string | null
  bidsSuppressedAt: Date | null
  bidsSuppressedFloorCents: number | null
  bidsSuppressedBy: string | null
  minBidCents: number | null
  maxBidCents: number | null
  /** Campaign.dynamicBidding.targetAcos as stored (a fraction), unchecked. */
  ownTargetAcos: unknown
  /** On the live-write allowlist: the brain decides only for these. */
  allowlisted: boolean
  /** BB-18 — Amazon's bidding strategy of the campaign (LEGACY_FOR_SALES, AUTO_FOR_SALES, MANUAL); null: not known. */
  biddingStrategy?: string | null
  /** BB-18 — the campaign's placement % now (Campaign.dynamicBidding.placementBidding), the bidding-API placements. */
  placements?: ReadonlyArray<{ placement: string; percentage: number }>
  /** AB-2 — the lanes a stop saved when it set them to 0 % (Campaign.suppressedFromPlacements); null: no stop holds them. */
  savedPlacements?: ReadonlyArray<{ placement: string; percentage: number }> | null
  /** Who set them to 0, as the memory says it (stop-recipe.ts lanesMemory). Absent: not known. */
  placesMemory?: LanesMemory | null
  /** AB-2 — the bidding strategy a stop switched from (Campaign.suppressedFromBiddingStrategy); null: none. */
  savedStrategy?: string | null
}

export interface AdGroupRow {
  id: string
  campaignId: string
  status: string
  bidsSuppressedAt: Date | null
  bidsSuppressedFloorCents: number | null
  bidsSuppressedBy: string | null
  /** Product families advertised (Product.parentId ?? Product.id), sorted. */
  families: string[]
  /** BB-8 — the products advertised (their own ids), sorted: break-even is read per product. */
  productIds?: string[]
}

export interface TargetRow {
  id: string
  adGroupId: string
  kind: string
  expressionType: string
  expressionValue: string
  bidCents: number
  /** Set while a stop holds the keyword at a floor (the no-pause policy): the bid to restore. */
  suppressedFromBidCents: number | null
}

/** The strategy as the brain reads it for one ad group (null: no strategy row in force). */
export interface StrategyRead {
  target: { kind: 'ACOS' | 'TACOS'; pct: number } | null
  /** The first ACoS target down the chain. */
  acosPct: number | null
  band: { loPct: number | null; hiPct: number | null } | null
  goal: string | null
  minBidCents: number | null
  maxBidCents: number | null
  maxChangePct: number | null
  /** BB-8 — the strategy's stop bid for the ad group (null: none set; the 2¢ floor then). */
  stopBidCents?: number | null
  /** BB-8 — LAUNCH only: days since the goal became LAUNCH on the row that sets it (null: not known). */
  launchDay?: number | null
  /** The target stands on a row of the product itself, not on its category's or the market's. */
  ownTarget?: true
}

/** BB-8 — an ad group's stock, as the brain reads it (ads-stock-risk.service.ts judges it). */
export type StockFact =
  | { kind: 'notBuyable'; stopBidCents: number; by: string }
  | { kind: 'lowCover'; factor: number; by: string }

/** BB-8 — what a playbook holds on a campaign: built and not started, floored by its phase, or stopped. */
export interface PlaybookFact { kind: 'notStarted' | 'phaseFloor' | 'stopped'; floorCents: number; label: string }

export interface MarketRows {
  market: string
  dataDay: string
  /** BB-7 review — a between-slots tick: no evidence was read, so no keyword has a goal (overrides and placements only). */
  light?: boolean
  campaigns: ReadonlyMap<string, CampaignRow>
  adGroups: ReadonlyMap<string, AdGroupRow>
  targets: readonly TargetRow[]
  evidence: ReadonlyMap<string, Evidence>
  /** BB-5 — each keyword's ad sales over the 30 settled days, in cents (TACoS). */
  adSales30?: ReadonlyMap<string, number>
  /** Listing price per family, in cents. */
  prices: ReadonlyMap<string, number>
}

export interface RunRows {
  /** Brakes that stop the whole market (posture, stale data). */
  marketBrakes: readonly string[]
  strategy: ReadonlyMap<string, StrategyRead>
  accountDefaultPct: number | null
  /** Targets a person set (or approved) a bid for in the last 60 days. */
  personHeld: ReadonlySet<string>
  /** Active BidHold rows: campaign-wide (targetId null) or per target. */
  holds: ReadonlyArray<{ campaignId: string; targetId: string | null; kind: string; by: string; until: Date | null; reason?: string | null; floorCents?: number | null }>
  /** Enrollment mode per campaign (HELD → a raise cap, BB-10 review). */
  enrollments: ReadonlyMap<string, { mode: string; heldBy: string | null; heldUntil: Date | null }>
  /** `nowcast`: a step taken with the rows read through the nowcast (nowcast.ts stepToStore). */
  lastSteps: ReadonlyMap<string, { dataDay: string; fromCents: number; toCents: number; nowcast?: boolean }>
  /** BB-5 — each family's total Amazon sales in the market over the 30 settled days, in cents (read for TACoS only). */
  familySales?: ReadonlyMap<string, number>
  /** BB-8 — per ad group: its stock (absent: nothing to say). */
  stock?: ReadonlyMap<string, StockFact>
  /** BB-18 — per keyword: the bid that served its window's clicks (absent: today's bid served them all). */
  servingBids?: ReadonlyMap<string, number>
  /** BB-7 — per campaign the brain owns: its hourly plan's hour (absent: no plan). */
  planHours?: ReadonlyMap<string, PlanHour>
  /** BB-7 — per campaign: its Min-bid entries this UTC day (rank-defend's and the brain's). */
  minBidEntries?: ReadonlyMap<string, number>
  /** BB-10 — per owned campaign whose spend this hour heads above 1.5 × its same-hour average: why its raises wait. */
  spendGuard?: ReadonlyMap<string, string>
  /** BB-8 — per campaign: what a playbook holds on it. */
  playbook?: ReadonlyMap<string, PlaybookFact>
  /** BB-8 — per keyword: the brain's last decision lowered it by an override; the bid of its last decision before. */
  lowered?: ReadonlyMap<string, { layer: DecisionLayer; heldCents: number; beforeCents: number | null; wrote?: boolean; retryDataDay?: string | null; foundCents?: number | null; /** Bid-page fix 10-10 */ giveBack?: GiveBack | null }>
  /** The keywords of owned campaigns whose newest bid is the brain's own write: a bid remembered there is the brain's record, not somebody's stop. */
  brainWroteLast?: ReadonlySet<string>
  /** BB-7 review — the campaigns the brain owns this run: a plan's floor mark on one is the brain's record. */
  owned?: ReadonlySet<string>
  /** BB-8 — per ad group: the revenue-weighted break-even ACoS of its products with usable profit data (a fraction). */
  breakEven?: ReadonlyMap<string, number>
  /** The same with the tax counted in, only where it is another number: the cap of a target a person set there (goal.ts). */
  breakEvenToday?: ReadonlyMap<string, number>
  /** BB-9 — per campaign: the rules' active inputs (BidDirective rows, rule-directives.ts). */
  directives?: ReadonlyMap<string, readonly DirectiveRow[]>
  /**
   * Batch 2 fix — per campaign whose product's budgets lever is the brain's (PROPOSE or AUTO): today's money brake
   * (money-brake.ts). Absent: none (OBSERVE, OFF, no brake) — the bids decide as before.
   */
  moneyBrakes?: ReadonlyMap<string, MoneyBrakeFact>
  /**
   * Owner decision A (10-10) — per keyword: its newest decision held the bid below the brain's own because of the plan's
   * hour (`evidence.beforeHour`): the bid it left, the bid it found, and the brain's own bid.
   */
  planHeld?: ReadonlyMap<string, { cents: number; fromCents: number; beforeCents: number }>
  /**
   * BB-17 — the intraday brakes of the campaigns the brain owns (intraday.ts; absent: NEXUS_BID_BRAIN_INTRADAY=off, or none
   * owned). In the facts only when `mode` is on; in shadow they are read and compared, never decided with (shadow.ts).
   */
  intraday?: IntradayRun
  /**
   * Lane 5 — per keyword with a target top-of-search impression share: the target, who set it, the reading and the last
   * share move (share-load.ts). Absent (no target anywhere, or a between-slots tick): nothing changes.
   */
  share?: ReadonlyMap<string, ShareFacts>
  /**
   * KAPI-B — per keyword with a goal, a max or a lock of its own (load.ts loadKeywordOwn). Absent (nothing set anywhere):
   * nothing changes.
   */
  keywordOwn?: ReadonlyMap<string, KeywordOwnFacts>
}

/**
 * KAPI-B — what a person set for one keyword itself, as the brain reads it: its own target ACoS and max bid (each with who
 * set it and when, in words), and the Owner's lock of its bid (the keyword's, or its ad group's).
 */
export interface KeywordOwnFacts {
  acos?: { pct: number; by: string } | null
  max?: { cents: number; by: string } | null
  lock?: { by: string } | null
}

/** BB-9 — one active BidDirective as the brain reads it; `label` names who asked ('rule "GALE IT — share of voice"'). */
export interface DirectiveRow {
  targetId: string | null
  lane: string | null
  kind: string
  valueCents: number | null
  valuePct: number | null
  label: string
}

const LANES: readonly string[] = ['TOP_OF_SEARCH', 'PRODUCT_PAGE', 'REST_OF_SEARCH']

/**
 * BB-9 — a keyword's inputs from its campaign's directives: the bid ceilings and floors that name it or the whole campaign,
 * the lane caps and floors, and the goal a rule set (the keyword's own before the campaign's; among several the lowest,
 * as for two ceilings — it spends less). A goal equal to the one in force is no input (design §2).
 */
export function directiveInputs(rows: readonly DirectiveRow[] | undefined, targetId: string, goalPct: number | null): {
  directives: Directive[]
  laneDirectives: LaneDirective[]
  goal: { pct: number; by: string } | null
} {
  const mine = (rows ?? []).filter((r) => r.targetId == null || r.targetId === targetId)
  const directives: Directive[] = []
  const laneDirectives: LaneDirective[] = []
  for (const r of mine) {
    if (r.lane != null) {
      if (LANES.includes(r.lane) && (r.kind === 'CEILING' || r.kind === 'FLOOR') && r.valueCents != null) laneDirectives.push({ lane: r.lane as LaneName, kind: r.kind, pct: r.valueCents, source: r.label })
    } else if ((r.kind === 'CEILING' || r.kind === 'FLOOR' || r.kind === 'SHARE_FLOOR') && r.valueCents != null && r.valueCents > 0) {
      directives.push({ kind: r.kind, cents: r.valueCents, source: r.label })
    }
  }
  const goals = (scope: 'own' | 'campaign') => mine.filter((r) => r.kind === 'GOAL' && r.lane == null && r.valuePct != null && r.valuePct > 0 && (scope === 'own' ? r.targetId === targetId : r.targetId == null))
  const pick = goals('own').length ? goals('own') : goals('campaign')
  const lowest = pick.length ? pick.reduce((a, b) => (b.valuePct! < a.valuePct! ? b : a)) : null
  const goal = lowest && lowest.valuePct !== goalPct ? { pct: lowest.valuePct!, by: lowest.label } : null
  return { directives, laneDirectives, goal }
}

/** Every product of an ad group out of stock (or without the Buy Box) → not buyable; every product short → its cover. */
export function stockFactOf(g: { risk: string; products: ReadonlyArray<{ units: number; daysOfCover: number | null; lowBelowDays: number | null; hasBuyBox: boolean | null }> }, stopBidCents: number): StockFact | null {
  const n = g.products.length
  if (!n) return null
  if (g.risk === 'out-of-stock') return { kind: 'notBuyable', stopBidCents, by: `out of stock (${n} product${n === 1 ? '' : 's'})` }
  if (g.products.every((p) => p.hasBuyBox === false)) return { kind: 'notBuyable', stopBidCents, by: `no Buy Box (${n} product${n === 1 ? '' : 's'})` }
  if (g.risk !== 'low-stock') return null
  // The shortest cover against its own line: 0.5 at none left, 1 at the line.
  let ratio = 1
  let words = ''
  for (const p of g.products) {
    if (p.daysOfCover == null || p.lowBelowDays == null || p.lowBelowDays <= 0) continue
    const r = Math.max(0, Math.min(1, p.daysOfCover / p.lowBelowDays))
    if (r < ratio) { ratio = r; words = `${p.daysOfCover} days of cover against a ${p.lowBelowDays}-day line` }
  }
  const factor = Math.round((0.5 + 0.5 * ratio) * 100) / 100
  return factor < 1 ? { kind: 'lowCover', factor, by: `low stock: ${words}` } : null
}

/** BB-8 — a stock fact as the override `decide` takes. */
export function stockOverride(f: StockFact): NonNullable<Overrides['stock']> {
  return f.kind === 'notBuyable' ? { notBuyable: true, stopBidCents: f.stopBidCents, by: f.by } : { coverFactor: f.factor, by: f.by }
}

/** BB-8 — a playbook fact as an override: a STOP for a stopped playbook, else its PHASE floor. */
export function playbookOverride(p: PlaybookFact): Partial<Overrides> {
  if (p.kind === 'stopped') return { stop: { bidCents: p.floorCents, by: `a playbook STOP (${p.label})` } }
  return { phase: { ...(p.kind === 'notStarted' ? { notStarted: true as const } : {}), floorCents: p.floorCents, by: p.kind === 'notStarted' ? `the playbook ${p.label} has not started` : `the phase of playbook ${p.label} floors this slot` } }
}

const add = (a: Evidence, b: Evidence): Evidence => ({ clicks: a.clicks + b.clicks, orders: a.orders + b.orders, salesCents: a.salesCents + b.salesCents, costCents: a.costCents + b.costCents })
const sum = (items: Iterable<Evidence>): Evidence => { let out = NO_EVIDENCE; for (const e of items) out = add(out, e); return out }
const familyKey = (g: AdGroupRow | undefined) => (g?.families.length ? g.families.join('|') : null)
const keywordKey = (t: TargetRow) => `${t.kind}|${t.expressionType}|${t.expressionValue.trim().toLowerCase()}`
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)

/**
 * The ad group's paid CPC ÷ bid: null under 10 clicks (the estimator then takes 0.85). BB-18 — each keyword's bid is the
 * one that served its window's clicks (`serving`), today's bid where none moved.
 */
export function cpcRatioOf(targets: readonly TargetRow[], ev: (id: string) => Evidence, serving?: ReadonlyMap<string, number>): number | null {
  let cost = 0
  let clicks = 0
  let bidClicks = 0
  for (const t of targets) {
    const e = ev(t.id)
    cost += e.costCents
    clicks += e.clicks
    bidClicks += e.clicks * (serving?.get(t.id) ?? t.bidCents)
  }
  return clicks >= 10 && bidClicks > 0 ? cost / bidClicks : null
}

/** BB-10 re-review — the BidHold kind auto-undo pins a keyword with after it put back a bid brain change. */
export const UNDO_PIN_KIND = 'UNDO_PIN'
/** Pre-go-live — a campaign-wide stop declared over another owner's stop (ads-bid-suppression.service.ts). */
export const STOP_HOLD_KIND = 'STOP'
/**
 * ONE BRAIN AB-2 — a person's own bidding strategy on a campaign the brain owns (brain-holds.ts recordStrategyHold): a
 * campaign-wide hold of the strategy lever, not of the bids — the stop recipe leaves the strategy alone until it ends.
 */
export const STRATEGY_HOLD_KIND = 'STRATEGY'
/**
 * #513 follow-up — the floor a STOP hold's owner declared: its own column (`BidHold.floorCents`), else — a STOP written
 * before that column — the head of its reason ("<n>¢ floor: …", as #513 wrote it). Null: neither.
 */
export function declaredStopFloor(h: { floorCents?: number | null; reason?: string | null }): number | null {
  if (h.floorCents != null) return h.floorCents
  const m = /^(\d+)¢ floor: /.exec(h.reason ?? '')
  return m ? Number(m[1]) : null
}

/** BB-7 review — a floor mark an hourly plan's Min-bid hour set (rank-defend's own prefixes, which the brain writes too). */
export const isPlanFloorMark = (by: string | null | undefined): boolean => !!by && /^automation:(rank-defend|rank-plan|dayparting)-/.test(by)

/** Who floored a campaign or ad group, read as an override. Null: not floored. */
export function floorOverride(by: string | null, floorCents: number | null, at: Date | null): Partial<Overrides> | null {
  if (!at) return null
  const cents = floorCents ?? 2
  const who = by ?? 'an engine'
  if (/retail/i.test(who)) return { stock: { notBuyable: true, stopBidCents: cents, by: who } }
  if (/rank|daypart|min-?bid/i.test(who)) return { minBidHour: { floorCents: cents } }
  return { stop: { bidCents: cents, by: who } }
}

/**
 * BB-8 — a campaign's floor and its ad group's floor together: when both say the same kind (two stops, say the monthly
 * cap on the campaign and a product cap on the ad group), the lower floor wins, as for any two overrides.
 */
export function mergeFloors(campaign: Partial<Overrides> | null, group: Partial<Overrides> | null): Overrides {
  const out: Overrides = { ...campaign }
  if (!group) return out
  const lower = <T>(a: T | null | undefined, b: T | null | undefined, cents: (x: T) => number): T | null | undefined =>
    a == null ? b : b == null ? a : cents(b) < cents(a) ? b : a
  if (group.stop !== undefined) out.stop = lower(out.stop, group.stop, (x) => x.bidCents)
  if (group.minBidHour !== undefined) out.minBidHour = lower(out.minBidHour, group.minBidHour, (x) => x.floorCents)
  if (group.stock !== undefined) out.stock = lower(out.stock, group.stock, (x) => ('notBuyable' in x ? x.stopBidCents : Number.MAX_SAFE_INTEGER))
  return out
}

/** Another stop says it too: it is no guess any more. Pure. */
const certain = (stop: Overrides['stop']): Overrides['stop'] => (stop?.guessed ? { bidCents: stop.bidCents, by: stop.by } : stop)

/** The target as the goal resolver reads it: the campaign's own, else the strategy's as written, else the account default. */
export function goalTarget(campaign: CampaignRow, s: StrategyRead | undefined, accountDefaultPct: number | null): Pick<GoalInputs, 'target' | 'acosFallbackPct'> {
  const own = campaign.ownTargetAcos
  if (typeof own === 'number' && Number.isFinite(own) && own > 0 && own <= 5) return { target: { kind: 'ACOS', pct: Math.round(own * 10_000) / 100 }, acosFallbackPct: null }
  if (s?.target) return { target: s.target, acosFallbackPct: s.acosPct ?? accountDefaultPct }
  if (accountDefaultPct != null && accountDefaultPct > 0) return { target: { kind: 'ACOS', pct: accountDefaultPct }, acosFallbackPct: null }
  return { target: null, acosFallbackPct: null }
}

/** Every allowlisted target of the market, as facts for `decide`. */
export function buildFacts(m: MarketRows, run: RunRows): TargetFacts[] {
  const ev = (id: string) => m.evidence.get(id) ?? NO_EVIDENCE
  const byGroup = new Map<string, TargetRow[]>()
  const byKeyword = new Map<string, TargetRow[]>()
  const groupsByFamily = new Map<string, string[]>()
  for (const t of m.targets) {
    byGroup.set(t.adGroupId, [...(byGroup.get(t.adGroupId) ?? []), t])
    const fam = familyKey(m.adGroups.get(t.adGroupId))
    if (fam) byKeyword.set(`${fam}#${keywordKey(t)}`, [...(byKeyword.get(`${fam}#${keywordKey(t)}`) ?? []), t])
  }
  for (const g of m.adGroups.values()) {
    const fam = familyKey(g)
    if (fam && byGroup.has(g.id)) groupsByFamily.set(fam, [...(groupsByFamily.get(fam) ?? []), g.id])
  }
  const groupEvidence = new Map([...byGroup].map(([id, ts]) => [id, sum(ts.map((t) => ev(t.id)))]))
  const familyEvidence = new Map([...groupsByFamily].map(([fam, ids]) => [fam, sum(ids.map((id) => groupEvidence.get(id)!))]))
  const market = sum(m.targets.map((t) => ev(t.id)))

  // BB-7 — a campaign already sitting in a Min-bid hour the brain floored (a keyword's last decision lowered it there):
  // this hour is no new entry for the anti-flap.
  const inMinBid = new Set<string>()
  for (const t of m.targets) {
    if (run.lowered?.get(t.id)?.layer !== 'min_bid_hour') continue
    const c = m.adGroups.get(t.adGroupId)?.campaignId
    if (c) inMinBid.add(c)
  }

  const out: TargetFacts[] = []
  for (const t of m.targets) {
    const group = m.adGroups.get(t.adGroupId)
    const campaign = group ? m.campaigns.get(group.campaignId) : undefined
    if (!group || !campaign?.allowlisted) continue
    const fam = familyKey(group)

    // The chain, most specific first; a level with the same members as the one below adds nothing.
    const chain: PoolNode[] = [{ level: 'target', evidence: ev(t.id), siblings: (byGroup.get(group.id) ?? []).map((s) => ev(s.id)) }]
    let members = 1
    const kw = fam ? byKeyword.get(`${fam}#${keywordKey(t)}`) ?? [] : []
    if (kw.length > members) { chain.push({ level: 'keyword', evidence: sum(kw.map((s) => ev(s.id))) }); members = kw.length }
    const inGroup = byGroup.get(group.id)?.length ?? 0
    if (inGroup > 1) chain.push({ level: 'adGroup', evidence: groupEvidence.get(group.id)!, siblings: fam ? (groupsByFamily.get(fam) ?? []).map((id) => groupEvidence.get(id)!) : undefined })
    if (fam && (groupsByFamily.get(fam)?.length ?? 0) > 1) chain.push({ level: 'product', evidence: familyEvidence.get(fam)!, siblings: [...familyEvidence.values()] })
    chain.push({ level: 'market', evidence: market })

    const s = run.strategy.get(group.id)
    const phase = s?.goal && (BRAIN_PHASES as readonly string[]).includes(s.goal) ? (s.goal as BrainPhase) : null
    const goal: GoalInputs = {
      ...goalTarget(campaign, s, run.accountDefaultPct), band: s?.band ?? null, phase,
      // BB-8 — the LAUNCH ramp's day and the profit cap (goal.ts); absent data: the goal says so.
      ...(phase === 'LAUNCH' ? { launchDay: s?.launchDay ?? null } : {}),
      breakEvenAcos: run.breakEven?.get(group.id) ?? null,
    }
    // BB-9 — a rule's inputs: its goal replaces the one in force for its scope (with the default band around it).
    const inputs = directiveInputs(run.directives?.get(campaign.id), t.id, goal.target?.kind === 'ACOS' ? goal.target.pct : null)
    // KAPI-B — a person's own goal for this keyword comes first: it beats a rule's GOAL directive and the campaign's or the
    // product's target, with the default band around it and no phase moving the aim (the goal as he set it).
    const own = run.keywordOwn?.get(t.id)
    if (own?.acos) {
      goal.target = { kind: 'ACOS', pct: own.acos.pct }
      goal.acosFallbackPct = null
      goal.band = null
      goal.phase = null
      delete goal.launchDay
    } else if (inputs.goal) {
      goal.target = { kind: 'ACOS', pct: inputs.goal.pct }
      goal.acosFallbackPct = null
      goal.band = null
    }
    // A target of this keyword, campaign or product is a person's: its cap stays what it was before the tax was taken out.
    const capOfOwn = own?.acos || inputs.goal || goalTarget(campaign, undefined, null).target || s?.ownTarget ? run.breakEvenToday?.get(group.id) : undefined
    if (capOfOwn != null) goal.ownTargetCapAcos = capOfOwn
    // BB-5 — a TACoS target: the family's total sales against its ad sales over 30 days (goal.ts converts the aim).
    if (goal.target?.kind === 'TACOS' && fam) {
      const totalCents = group.families.reduce((n, f) => n + (run.familySales?.get(f) ?? 0), 0)
      const adCents = (groupsByFamily.get(fam) ?? []).reduce((n, id) => n + (byGroup.get(id) ?? []).reduce((k, x) => k + (m.adSales30?.get(x.id) ?? 0), 0), 0)
      goal.sales = { totalCents, adCents }
    }

    // Overrides.
    // BB-7 review — on a campaign the brain owns, a plan's Min-bid floor mark is the brain's own record of that floor
    // (shadow.ts rememberFloors: kept for rank-defend to give back after a hand-back) — with or without a plan hour now,
    // so a plan switched off during its floor gives the bids back: the plan's hour (or none) decides, never the mark.
    const hour = run.planHours?.get(campaign.id)
    const planFloor = !!run.owned?.has(campaign.id) && !!campaign.bidsSuppressedAt && isPlanFloorMark(campaign.bidsSuppressedBy)
    const overrides: Overrides = mergeFloors(planFloor ? null : floorOverride(campaign.bidsSuppressedBy, campaign.bidsSuppressedFloorCents, campaign.bidsSuppressedAt), floorOverride(group.bidsSuppressedBy, group.bidsSuppressedFloorCents, group.bidsSuppressedAt))
    // A keyword a stop floored on its own keeps its remembered bid: the stop decides until it lifts. BB-7 review — a bid the
    // brain saved itself is its record, not a stop: since its last unlowered decision the brain WROTE a floor (Min-bid,
    // stop, stock, phase) or a give-back on it (a refused one included). Pre-go-live — a give-back that only held does
    // not count: a floor someone else wrote, which the brain only ever held, keeps its stop.
    const low = run.lowered?.get(t.id)
    // Neither is one where the brain wrote the bid last, whatever became of that write: read as somebody's stop, a way back that Amazon refused after the next
    // look had counted on it left the bid low for good.
    const brainMemory = low?.wrote === true || run.brainWroteLast?.has(t.id) === true
    if (!brainMemory && !overrides.stop && !overrides.stock && !overrides.minBidHour && t.suppressedFromBidCents != null) {
      overrides.stop = { bidCents: t.bidCents, by: `a stop (its ${t.suppressedFromBidCents}¢ bid remembered)`, ...(planFloor ? { guessed: true as const } : {}) }
    }
    // BB-8 — stock from its source (an ad group's products), unless a retail-guard floor already says so.
    const stock = run.stock?.get(group.id)
    if (stock && !overrides.stock) overrides.stock = stockOverride(stock)
    // BB-8 — what a playbook holds: a STOP (the lower floor when another stop is in force), its PHASE floor otherwise.
    const pb = run.playbook?.get(campaign.id)
    if (pb) {
      const o = playbookOverride(pb)
      // A stop already in force and a playbook STOP: the lower floor wins (mergeFloors), as for any two stops.
      if (o.stop) overrides.stop = certain(mergeFloors({ stop: overrides.stop }, { stop: o.stop }).stop)
      if (o.phase) overrides.phase = o.phase
    }
    // AB-2 — a STRATEGY hold holds the bidding strategy, not the bids (shadow.ts strategyHolds reads it).
    const holds = run.holds.filter((h) => h.campaignId === campaign.id && h.kind !== STRATEGY_HOLD_KIND && (h.targetId == null || h.targetId === t.id))
    // BB-8 — an auto-undo hold freezes (lowering still allowed); every other hold pins.
    // BB-10 re-review — a person's (or Claude's) hold before auto-undo's own pin: a floor may override that one (decide.ts).
    const hold = holds.find((h) => h.kind !== 'AUTO_UNDO' && h.kind !== UNDO_PIN_KIND && h.kind !== STOP_HOLD_KIND) ?? holds.find((h) => h.kind === UNDO_PIN_KIND)
    // Pre-go-live — each stop declared while another owner's stop held the mark (ads-bid-suppression.service.ts
    // declareOwnedStop): a STOP too, at the floor its owner declared (declaredStopFloor; the strategy's stop bid, else 2¢,
    // only for a hold that names none); with two stops the lower floor wins (decide.ts).
    for (const h of holds) {
      if (h.kind !== STOP_HOLD_KIND || h.targetId != null) continue
      const cents = declaredStopFloor(h) ?? s?.stopBidCents ?? 2
      overrides.stop = !overrides.stop || cents < overrides.stop.bidCents ? { bidCents: cents, by: `a stop by ${h.by}` } : certain(overrides.stop)
    }
    const undoHold = holds.find((h) => h.kind === 'AUTO_UNDO')
    if (campaign.pinBids) overrides.pin = { by: campaign.pinnedBy ? `bids pinned by ${campaign.pinnedBy}` : 'pinned bids' }
    // KAPI-B — the Owner's lock of this keyword's bid (or its ad group's): the brain leaves it, as a person's pin.
    else if (own?.lock) overrides.pin = { by: own.lock.by }
    else if (hold) overrides.pin = { by: `${hold.kind === UNDO_PIN_KIND ? 'auto-undo pin' : `${hold.kind.toLowerCase()} hold`} by ${hold.by}`, until: day(hold.until), ...(hold.kind === UNDO_PIN_KIND ? { soft: true as const } : {}) }
    else if (run.personHeld.has(t.id)) overrides.pin = { by: 'a person (their bid of the last 60 days)' }
    const enrollment = run.enrollments.get(campaign.id)
    // BB-10 review — a HELD campaign raises nothing (decide's raise cap, inside the goal path: the band, the minimum change
    // and once per data day still apply, so an in-band keyword does not move); it is not a freeze walking bids down.
    const heldWhy = enrollment?.mode === 'HELD' ? `the campaign is held by ${enrollment.heldBy ?? 'a hold'}${enrollment.heldUntil ? ` until ${day(enrollment.heldUntil)}` : ''}` : null
    if (undoHold) overrides.freeze = { by: `${undoHold.by}${undoHold.until ? ` until ${day(undoHold.until)}` : ''}` }
    // Batch 2 fix — the money brain's brake (money-brake.ts), after the Owner's pin is known: one of the weakest campaigns
    // stops at the stop bid (a STOP, given back when it lifts) unless he pins its bids; every other campaign under the brake
    // steps down a day (MONEY, after every other override); hold_raises holds the raises (the raise cap below).
    const brake = run.moneyBrakes?.get(campaign.id)
    if (brake && brake.level !== 'hold_raises') {
      if (brake.floor && (!overrides.pin || overrides.pin.soft)) {
        overrides.stop = certain(mergeFloors({ stop: overrides.stop }, { stop: { bidCents: s?.stopBidCents ?? 2, by: `${brake.why}: one of its weakest campaigns stops until back on pace` } }).stop)
      } else overrides.money = { stepPct: brake.stepPct, by: brake.why }
    }
    const moneyHold = brake?.level === 'hold_raises' ? `${brake.why}: no raises` : null

    // AB-2 — the stop recipe's memory stands for the campaign as it serves: a stop (or a Min-bid hour) holds its lanes at
    // 0 % and its strategy at down only only while it lasts, and the tick that ends it puts both back. So the bid stack —
    // the limits, the plan's lanes, the give-back — is measured as if no stop had happened (stop-recipe.ts).
    const strategy = { biddingStrategy: campaign.savedStrategy ?? campaign.biddingStrategy ?? null }
    // BB-7 — the campaign's hourly plan, where the brain owns it: its lanes, a Min-bid floor (the lower floor wins), the why.
    const plan = hour ? planFacts(hour, strategy, { entriesToday: run.minBidEntries?.get(campaign.id) ?? 0, inMinBid: inMinBid.has(campaign.id), maxEntries: MAX_MIN_BID_ENTRIES_PER_DAY }) : null
    if (plan?.minBidHour && (!overrides.minBidHour || plan.minBidHour.floorCents < overrides.minBidHour.floorCents)) overrides.minBidHour = plan.minBidHour
    // BB-18 — the most a click can cost against the base bid: the placements that served and those the plan sets.
    const served = (campaign.savedPlacements ?? campaign.placements ?? []).map((p) => ({ planPct: p.percentage, dynamic: laneHeadroom(strategy.biddingStrategy, p.placement), lane: laneOf(p.placement) }))
    const ratioCeiling = stackCeiling([...served, ...(plan?.ceilingLanes ?? plan?.lanes ?? []), { planPct: 0, dynamic: laneHeadroom(strategy.biddingStrategy, 'PLACEMENT_TOP') }])

    const brakes = [...run.marketBrakes]
    if (campaign.status !== 'ENABLED') brakes.push(`campaign ${campaign.status.toLowerCase()}`)
    if (group.status !== 'ENABLED') brakes.push(`ad group ${group.status.toLowerCase()}`)

    out.push({
      targetId: t.id,
      currentCents: t.bidCents,
      // BB-7 review — a between-slots tick read no evidence: no chain, so no goal (decide holds with no_goal).
      chain: m.light ? [] : chain,
      parentCpcRatio: cpcRatioOf(byGroup.get(group.id) ?? [], ev, run.servingBids),
      servingCents: run.servingBids?.get(t.id) ?? null,
      savedCents: t.suppressedFromBidCents,
      ratioCeiling,
      ...(plan?.lanes.length ? { lanes: plan.lanes } : {}),
      ...(plan ? { planNote: plan.note } : {}),
      // Owner decision A (10-10) — whose ceiling this hour's lanes carry, and the bid the plan's hour last held it to.
      ...(plan?.lanes.length && !plan.minBidHour ? { hourWords: hourWords(hour?.window) } : {}),
      ...(run.planHeld?.get(t.id) ? { planHeld: run.planHeld.get(t.id)! } : {}),
      ...(heldWhy || run.spendGuard?.has(campaign.id) || moneyHold ? { raiseCap: [heldWhy, run.spendGuard?.get(campaign.id), moneyHold].filter(Boolean).join('; ') } : {}),
      listPriceCents: group.families.map((f) => m.prices.get(f)).find((p) => p != null && p > 0) ?? null,
      goal,
      limits: {
        minBidCents: s?.minBidCents ?? null,
        maxBidCents: s?.maxBidCents ?? null,
        maxChangePct: s?.maxChangePct ?? null,
        campaignMinCents: campaign.minBidCents,
        campaignMaxCents: campaign.maxBidCents,
        // Owner decision A (10-10) — no day ceiling: this hour's plan ceiling holds the bid (its lanes, decide.ts holdToHour).
        // KAPI-B — a person's own max for this keyword (absent: none).
        ...(own?.max ? { keywordMaxCents: own.max.cents } : {}),
      },
      dataDay: m.dataDay,
      lastStep: run.lastSteps.get(t.id) ?? null,
      brakes,
      overrides,
      restore: run.lowered?.get(t.id) ?? null,
      ...(inputs.directives.length ? { directives: inputs.directives } : {}),
      ...(inputs.laneDirectives.length ? { laneDirectives: inputs.laneDirectives } : {}),
      ...(own?.acos ? { goalOwn: own.acos.by } : inputs.goal ? { goalBy: inputs.goal.by } : {}),
      ...(run.share?.has(t.id) ? { share: run.share.get(t.id)! } : {}),
    })
  }
  // BB-17 — the intraday brakes, switched on: each owned campaign's in its keywords' facts (the stack measured as above:
  // the stop's memory first, the strategy it saved). Shadow and off: the facts exactly as before.
  return run.intraday?.mode === 'on' ? applyIntradayAll(out, run.intraday, intradayCampaigns(m)) : out
}

/** BB-17 — each keyword's campaign as the intraday brakes measure its stack (the placements that serve, its strategy). */
function intradayCampaigns(m: MarketRows): (targetId: string) => { id: string; placements: ReadonlyArray<{ placement: string; percentage: number }>; biddingStrategy: string | null } | null {
  const groupOf = new Map(m.targets.map((t) => [t.id, t.adGroupId]))
  return (targetId) => {
    const c = m.campaigns.get(m.adGroups.get(groupOf.get(targetId) ?? '')?.campaignId ?? '')
    return c ? { id: c.id, placements: c.savedPlacements ?? c.placements ?? [], biddingStrategy: c.savedStrategy ?? c.biddingStrategy ?? null } : null
  }
}
