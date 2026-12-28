/**
 * The questions of Nexus in one shape (AdsTodayAsk), whoever asks: a rule of Amazon, an AI goal, an idea, a rule of eBay, a
 * request in Approvals. Pure (`asks-pure.vitest.test.ts`): it reads nothing, and it writes no sentence. The reasons stay in
 * the words of their asker; the page says them in plain words.
 *
 * "A month" is counted the same way for all of them:
 *   a new bid, a new place   the ads cost of 30 days, times how much dearer or cheaper a click gets. How many people click is
 *                            not known before, so with "more" it is the upper end.
 *   a new budget             30 times the difference: at most, because a budget is not always used up
 *   a block, a pause         the whole ads cost of 30 days. Without any sale it is money that bought nothing (`pure`)
 *   a new keyword            the ads cost of 30 days moves with the search; its sales are in the numbers
 */
import { ebayStamp, stampOf } from '../yes-shown.js'
import type { AdsTodayAsk, AdsTodayDoes, AdsTodayKind, AdsTodayMoney, AdsTodayNumbers, AdsTodayShop, AdsTodayValue, AdsTodayView } from '@nexus/shared/ads-today'
import type { QueueRow } from '@nexus/shared/approval-queue'
import type { SuggestionCurrent, SuggestionFamily, SuggestionMetrics, SuggestionSource, SuggestionSuggested } from '../ads-suggestions.service.js'
import type { RecCategory, Recommendation } from '../ads-recommendations.service.js'

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const num = (v: unknown): number | null => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(/[€£$%\s]/g, '').replace(',', '.')) : NaN; return Number.isFinite(n) ? n : null }
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
export const money = (cents: number | null | undefined, to?: number | null): AdsTodayValue | null => (cents == null ? null : { unit: 'money', v: cents, ...(to != null && to !== cents ? { to } : {}) })
export const percent = (v: number | null | undefined): AdsTodayValue | null => (v == null ? null : { unit: 'percent', v })
export const word = (v: string | null | undefined): AdsTodayValue | null => (v ? { unit: 'word', v } : null)

/** How far back the lists of what is over go; null: no end. `older`: a person asked for what stands behind it. */
export const backDays = (view: AdsTodayView, older = false): number | null => (older || view === 'waiting' || view === 'quiet' ? null : 30)

/** What a place holds about the campaign of a question. */
export interface AskPlace { market: string | null; currency: string | null; product: { id: string; name: string } | null; portfolio: { id: string; name: string } | null }
export const NO_PLACE: AskPlace = { market: null, currency: null, product: null, portfolio: null }

// ── a month ─────────────────────────────────────────────────────────────────────────────────────

const day30 = (n: AdsTodayNumbers | null) => (n && n.spendCents != null && n.days > 0 ? (n.spendCents * 30) / n.days : null)
export function monthOf(does: AdsTodayDoes, now: AdsTodayValue | null, next: AdsTodayValue | null, n: AdsTodayNumbers | null): AdsTodayMoney | null {
  const cost = day30(n), a = now && typeof now.v === 'number' ? now.v : null, b = next && typeof next.v === 'number' ? next.v : null, unsold = n?.salesCents === 0 && (n.spendCents ?? 0) > 0 ? { pure: true as const } : {}
  const say = (cents: number | null, way: AdsTodayMoney['way'], more: Partial<AdsTodayMoney> = {}): AdsTodayMoney | null => (cents == null || Math.round(cents) <= 0 ? null : { cents: Math.round(cents), way, ...more })
  switch (does) {
    case 'budget': return a == null || b == null ? null : say(Math.abs(b - a) * 30, b > a ? 'more' : 'less', { most: true })
    case 'block': case 'pause': case 'low': return say(cost, 'less', unsold)
    case 'keyword': return say(cost, 'move')
    case 'bid': case 'place': {
      if (cost == null || a == null || b == null) return null
      const share = does === 'place' ? (100 + b) / (100 + a) : a > 0 ? b / a : null
      return share == null ? null : say(cost * Math.abs(share - 1), share > 1 ? 'more' : 'less', share > 1 ? { most: true } : unsold)
    }
    default: return null
  }
}

// ── a rule of Amazon ────────────────────────────────────────────────────────────────────────────

export interface RuleAskRow {
  id: string; ruleId: string; ruleName: string | null; marketplace: string | null; entityType: string; entityId: string; entityName: string | null
  proposedAction: unknown; status: string; createdAt: Date; lastSeenAt: Date | null
  family: SuggestionFamily; source: SuggestionSource; metrics: SuggestionMetrics | null; current: SuggestionCurrent; suggested: SuggestionSuggested
  volume: number | null; searchVolumeWeekStart: string | null
}
export interface RuleSays { name: string; checks: string | null; over: string | null; acosPct: number | null }

const KIND_OF_FAMILY: Record<SuggestionFamily, AdsTodayKind> = { bids: 'bid', 'new-keywords': 'new', negatives: 'block', budget: 'budget', placement: 'place', other: 'other' }
const SWEEPS = new Set(['harvest_and_negate', 'sync_negatives_across_campaigns', 'isolate_product_terms'])
function doesOf(type: string, family: SuggestionFamily): AdsTodayDoes {
  if (type === 'pause_target') return 'pause'
  if (type === 'enable_target') return 'start'
  if (SWEEPS.has(type)) return 'sweep'
  return family === 'bids' ? 'bid' : family === 'budget' ? 'budget' : family === 'placement' ? 'place' : family === 'new-keywords' ? 'keyword' : family === 'negatives' ? 'block' : 'other'
}
export const numbersOf = (m: (Partial<SuggestionMetrics> & { windowDays?: number }) | null | undefined): AdsTodayNumbers | null =>
  (!m ? null : { days: m.windowDays ?? 30, views: m.impressions ?? null, clicks: m.clicks ?? null, spendCents: m.spendCents ?? null, salesCents: m.salesCents ?? null, orders: m.orders ?? null })

export function ruleAsk(r: RuleAskRow, rule: RuleSays | null, place: AskPlace, groups: GroupNames = new Map()): AdsTodayAsk {
  const a = obj(r.proposedAction), type = String(a.type ?? ''), does = doesOf(type, r.family), s = r.source, sweep = does === 'sweep'
  // The rule's own numbers, of its own days, when it wrote them down; else the last 30 days.
  const own = numbersOf(obj(a.metrics) as Partial<SuggestionMetrics>), numbers = own?.clicks != null ? own : numbersOf(r.metrics)
  const lands = (r.suggested.destinations ?? []).map((d) => ({ campaign: d.campaignName, group: d.adGroupName, match: d.matchType, bidCents: d.bidCents }))
  const [now, next]: [AdsTodayValue | null, AdsTodayValue | null] = does === 'pause' || does === 'start' ? [word(r.current.entityStatus === 'PAUSED' ? 'paused' : 'on'), word(does === 'pause' ? 'paused' : 'on')]
    : does === 'bid' ? [money(r.current.bidCents), money(r.suggested.bidCents)]
      : does === 'budget' ? [money(cents(r.current.dailyBudgetEur)), money(cents(r.suggested.budgetEur))]
        : does === 'place' ? [percent(r.current.placementPct), percent(r.suggested.placementPct)]
          : does === 'keyword' ? [null, money(r.suggested.bidCents, r.suggested.bidCentsMax)]
            : does === 'block' ? [word('shown'), word(lands[0]?.match?.includes('PHRASE') ? 'block_phrase' : 'block_exact')]
              : sweep ? [null, word('sweep')] : [null, word(text(a.wouldChange))]
  const goal = r.current.targetAcosPct != null ? { pct: r.current.targetAcosPct, from: 'campaign' as const } : rule?.acosPct != null ? { pct: rule.acosPct, from: 'rule' as const } : null
  return {
    id: `rule:${r.id}`, from: 'rule', ref: r.id, kind: KIND_OF_FAMILY[r.family], does, channel: 'amazon', market: r.marketplace ?? place.market, currency: place.currency,
    name: sweep ? '' : does === 'budget' || does === 'place' ? s.campaignName ?? s.label : s.keyword ?? s.label, match: s.matchType ?? null, lane: does === 'place' ? text(a.placement) ?? 'PLACEMENT_TOP' : null,
    campaign: s.campaignId ? { id: s.campaignId, name: s.campaignName ?? '' } : null, group: s.adGroupId ? { id: s.adGroupId, name: s.adGroupName ?? '' } : null, product: place.product, portfolio: place.portfolio,
    by: { kind: 'rule', id: r.ruleId, name: rule?.name ?? r.ruleName ?? '' }, why: text(a.reason), checks: rule?.checks ?? null, over: rule?.over ?? null, now, next, money: sweep ? null : monthOf(does, now, next, numbers), numbers: sweep ? null : numbers, goal,
    volume: r.volume != null ? { n: r.volume, week: r.searchVolumeWeekStart } : null, askedAt: r.createdAt.toISOString(), seenAt: r.lastSeenAt?.toISOString() ?? null, strong: null, atOnce: false, set: null, noYes: null,
    ...(r.entityType === 'AD_TARGET' ? { target: r.entityId } : {}),
    own: (does === 'bid' || does === 'budget' || does === 'place') && next !== null, lands: sweep ? sweepLands(a, groups) : lands, stamp: stampOf(r, false), stampMoney: stampOf(r, true),
  }
}
const cents = (eur: number | null | undefined) => (eur == null ? null : Math.round(eur * 100))
/** A sweep names what it would do, line by line (its dry run's `items`, at most 200). `groups`: the names of the ad groups, by the shop's number. */
export type GroupNames = ReadonlyMap<string, { group: string; campaign: string }>
const STEP: Record<string, string> = { negate: 'NEGATIVE_EXACT', create: 'EXACT', handover: 'NEGATIVE_EXACT' }
function sweepLands(a: Obj, groups: GroupNames): AdsTodayAsk['lands'] {
  return (Array.isArray(a.items) ? a.items : []).flatMap((x) => {
    const o = obj(x), q = text(o.query), match = STEP[String(o.step ?? '')], at = groups.get(String(o.externalAdGroupId ?? ''))
    return q && match ? [{ campaign: at?.campaign ?? null, group: q, match, bidCents: null }] : []
  })
}

// ── an AI goal ──────────────────────────────────────────────────────────────────────────────────

export interface GoalAskRow { id: string; at: Date; module: string; action: string; campaignId: string | null; campaignName: string | null; before: unknown; after: unknown; reason: string; planId: string; planName: string | null; planEnabled: boolean; status: string }
const GOAL_CAN = new Set(['bid', 'budget', 'placement'])
export function goalAsk(r: GoalAskRow, place: AskPlace, bids: number | null): AdsTodayAsk {
  const before = obj(r.before), after = obj(r.after), c = (o: Obj) => num(o.cents), does: AdsTodayDoes = r.module === 'budget' ? 'budget' : r.module === 'bid' || r.module === 'placement' ? 'goal' : 'look'
  const now = money(c(before)), next = money(c(after))
  return {
    id: `goal:${r.id}`, from: 'goal', ref: r.id, kind: 'ai', does, channel: 'amazon', market: place.market, currency: place.currency, name: r.campaignName ?? '', match: null, lane: r.module === 'placement' ? 'PLACEMENT_TOP' : null,
    campaign: r.campaignId ? { id: r.campaignId, name: r.campaignName ?? '' } : null, group: null, product: place.product, portfolio: place.portfolio, by: { kind: 'goal', id: r.planId, name: r.planName ?? '' },
    why: r.reason, checks: null, over: null, now, next, money: does === 'budget' ? monthOf('budget', now, next, null) : null, numbers: null, goal: null, volume: null, askedAt: r.at.toISOString(), seenAt: null, strong: null, atOnce: false,
    set: r.module === 'bid' ? bids : null, noYes: !r.planEnabled ? 'goal_off' : !GOAL_CAN.has(r.module) ? 'goal_only_says' : null, own: false, lands: [],
  }
}

// ── an idea of Nexus ────────────────────────────────────────────────────────────────────────────

const IDEA: Record<RecCategory, { kind: AdsTodayKind; does: AdsTodayDoes }> = {
  bid: { kind: 'bid', does: 'bid' }, negative: { kind: 'block', does: 'block' }, graduate: { kind: 'new', does: 'keyword' }, budget: { kind: 'budget', does: 'budget' }, sov: { kind: 'other', does: 'look' }, retail: { kind: 'other', does: 'low' },
}
/** What an idea names only by a number: read for all of them at once. */
export interface IdeaFacts { market: string | null; campaign: AdsTodayAsk['campaign']; group: AdsTodayAsk['group']; nowCents: number | null; match: string | null }
/**
 * The bid a new keyword starts with. The idea names none, so the harvest took the price of a click of its search, at least 0.05
 * (ads-harvest.service.ts startBid): the page says that number, and the yes carries it. Null: no click to count from. Pure.
 */
export function startBidOf(g: Record<string, unknown>): number | null {
  const own = cents(num(g.bidEur)), clicks = num(g.clicks), cost = num(g.costCents)
  return own ?? (clicks && cost !== null ? Math.max(5, Math.round(cost / clicks)) : null)
}
/** An old idea has no currency of its own any more: then it is the one of its place. */
export function ideaAsk(r: Omit<Recommendation, 'currency'> & { currency?: string }, days: number, facts: IdeaFacts, place: AskPlace, at: Date): AdsTodayAsk {
  const { kind, does } = IDEA[r.category], pay = obj(r.apply?.payload), first = (k: string) => obj((pay[k] as unknown[] | undefined)?.[0]), numbers = r.metrics ? numbersOf({ ...(r.metrics as Partial<SuggestionMetrics>), windowDays: days }) : null
  const start = does === 'keyword' ? startBidOf(first('graduations')) : null, apply = r.apply && start !== null ? { ...r.apply, payload: { ...pay, graduations: [{ ...first('graduations'), bidEur: start / 100 }, ...((pay.graduations as unknown[]) ?? []).slice(1)] } } : r.apply
  const quoted = r.title.match(/“(.+?)”/)?.[1] ?? null
  const now = does === 'bid' || does === 'budget' ? money(facts.nowCents) : does === 'block' ? word('shown') : null
  const next = does === 'bid' ? money(num(first('changes').proposedBidCents)) : does === 'budget' ? money(num(first('changes').proposedBudgetCents)) : does === 'block' ? word('block_exact') : does === 'keyword' ? money(start) ?? word('exact') : does === 'low' ? word('low') : word('look')
  return {
    id: `idea:${r.id}`, from: 'idea', ref: r.id, kind, does, channel: 'amazon', market: facts.market ?? place.market, currency: r.currency ?? place.currency, name: does === 'budget' || does === 'low' ? facts.campaign?.name ?? r.title : quoted ?? r.title, match: facts.match, lane: null,
    campaign: facts.campaign, group: facts.group, product: place.product, portfolio: place.portfolio, by: { kind: 'idea', id: null, name: '' }, why: r.detail, checks: null, over: null, now, next, money: monthOf(does, now, next, numbers), numbers, goal: null, volume: null,
    askedAt: at.toISOString(), seenAt: at.toISOString(), strong: r.severity, atOnce: false, set: null, noYes: r.apply ? null : 'only_an_idea', own: false, lands: [], ...(apply ? { apply } : {}),
  }
}

// ── a rule of eBay ──────────────────────────────────────────────────────────────────────────────

export interface EbayAskRow { id: string; ruleId: string | null; kind: string; entityRef: unknown; proposedAction: unknown; reasoning: unknown; estimatedImpact: unknown; status: string; createdAt: Date }
const EBAY: Record<string, { kind: AdsTodayKind; does: AdsTodayDoes }> = {
  adjust_ad_rate: { kind: 'bid', does: 'rate' }, rate_discovery_step: { kind: 'bid', does: 'rate' }, step_ad_rate: { kind: 'bid', does: 'rate' }, bid_down_keyword: { kind: 'bid', does: 'bid' }, bid_up_keyword: { kind: 'bid', does: 'bid' }, adjust_bid: { kind: 'bid', does: 'bid' },
  pause_keyword: { kind: 'bid', does: 'pause' }, pause_ad: { kind: 'other', does: 'ad_out' }, reactivate_ad: { kind: 'other', does: 'start' }, enroll_catch_all: { kind: 'other', does: 'start' }, add_negative: { kind: 'block', does: 'block' }, add_negative_keyword: { kind: 'block', does: 'block' },
  raise_budget: { kind: 'budget', does: 'budget' }, lower_budget: { kind: 'budget', does: 'budget' }, adjust_budget: { kind: 'budget', does: 'budget' }, alert: { kind: 'other', does: 'look' },
}
/** The kinds whose yes the eBay part can carry out (ebay-ads-automation.service.ts applyProposalAction). */
export const EBAY_CAN: ReadonlySet<string> = new Set(['adjust_ad_rate', 'pause_ad', 'reactivate_ad', 'pause_keyword', 'bid_down_keyword', 'rate_discovery_step', 'enroll_catch_all', 'alert'])
/** eBay writes GB where Nexus says UK. */
export const ebayMarket = (m: unknown): string | null => text(m)?.replace(/^EBAY_/, '').replace(/^GB$/, 'UK') ?? null

export function ebayAsk(p: EbayAskRow, name: string | null, rule: string | null, place: AskPlace): AdsTodayAsk {
  const ref = obj(p.entityRef), act = obj(p.proposedAction), why = obj(p.reasoning), facts = obj(why.facts), { kind, does } = EBAY[p.kind] ?? { kind: 'other' as const, does: 'other' as const }, m = ebayMarket(ref.marketplace) ?? place.market
  const value = (v: unknown): AdsTodayValue | null => (does === 'rate' ? percent(num(v)) ?? word(v == null ? null : String(v)) : does === 'bid' || does === 'budget' ? money(cents(num(v))) : word(v == null ? null : String(v))), now = value(act.from), next = value(act.to)
  const numbers: AdsTodayNumbers | null = facts.clicks == null && facts.impressions == null ? null : { days: num(why.windowDays) ?? 30, views: num(facts.impressions), clicks: num(facts.clicks), spendCents: num(facts.adFeesCents), salesCents: num(facts.salesCents), orders: num(facts.soldQty) }
  // The rule counts for a week what its change costs or saves.
  const week = num(obj(p.estimatedImpact).feesDeltaCentsPerWeek), month: AdsTodayMoney | null = week ? { cents: Math.round((Math.abs(week) * 30) / 7), way: week < 0 ? 'less' : 'more', ...(numbers?.salesCents === 0 && week < 0 ? { pure: true as const } : {}) } : null
  const conditions = Array.isArray(why.conditionResults) ? (why.conditionResults as Obj[]) : []
  return {
    id: `ebay:${p.id}`, from: 'ebay', ref: p.id, kind, does, channel: 'ebay', market: m, currency: place.currency, name: text(ref.keywordText) ?? name ?? text(ref.listingId) ?? text(ref.campaignName) ?? '', match: null, lane: null,
    campaign: text(ref.campaignId) ? { id: String(ref.campaignId), name: text(ref.campaignName) ?? '', channel: 'ebay' } : null, group: null, product: place.product, portfolio: null, by: { kind: 'ebay_rule', id: p.ruleId, name: rule ?? text(why.rule) ?? '' },
    why: text(why.why) ?? text(why.clampNote), checks: conditions.length ? JSON.stringify(conditions) : null, over: null, now, next, money: month, numbers, goal: num(why.breakEven) != null ? { pct: num(why.breakEven)!, from: 'rule' } : null, volume: null,
    askedAt: p.createdAt.toISOString(), seenAt: null, strong: null, atOnce: true, set: Array.isArray(ref.listingIds) ? ref.listingIds.length : null, noYes: EBAY_CAN.has(p.kind) ? null : 'ebay_has_no_way', own: false, lands: [], stamp: ebayStamp(p), says: { ...(act.from == null ? {} : { now: String(act.from) }), ...(act.to == null ? {} : { next: String(act.to) }) },
  }
}

// ── a request in Approvals ──────────────────────────────────────────────────────────────────────

const ASKED: ReadonlyArray<readonly [RegExp, AdsTodayKind, AdsTodayDoes]> = [
  [/negative|block|waste/, 'block', 'block'], [/harvest|graduate|new-keyword|add-keyword/, 'new', 'keyword'], [/placement|top-of-search/, 'place', 'place'], [/budget|portfolio-cap/, 'budget', 'budget'], [/bid/, 'bid', 'bid'],
]
export const askedKind = (tool: string): { kind: AdsTodayKind; does: AdsTodayDoes } => { const x = ASKED.find(([r]) => r.test(tool)); return x ? { kind: x[1], does: x[2] } : { kind: 'other', does: 'other' } }
export function askedAsk(r: QueueRow, place: AskPlace): AdsTodayAsk {
  const { kind, does } = askedKind(r.toolName), one = r.changeCount === 1 ? r.changes[0] : null
  return {
    id: `asked:${r.id}`, from: 'asked', ref: r.id, kind, does, channel: r.channel === 'EBAY' ? 'ebay' : 'amazon', market: r.market, currency: place.currency, name: r.target?.name ?? r.target?.sku ?? r.title, match: null, lane: null,
    campaign: null, group: null, product: place.product, portfolio: null, by: { kind: r.asker.kind === 'claude' ? 'claude' : /brain/i.test(r.asker.label) ? 'brain' : 'helper', id: null, name: r.asker.label }, why: r.summary ?? r.title, checks: null, over: null,
    now: word(one?.from), next: word(one?.to ?? (r.changeCount > 1 ? 'sweep' : null)), money: null, numbers: null, goal: null, volume: null, askedAt: r.requestedAt, seenAt: null, strong: null, atOnce: false, set: r.changeCount > 1 ? r.changeCount : null,
    noYes: r.needsCode ? 'needs_code' : r.canApprove ? null : r.cannotApproveWhy ?? 'not_yours', own: false, lands: [],
  }
}

// ── what became of a yes ────────────────────────────────────────────────────────────────────────

/** The five states a delivery has, as the page tells them apart: held by Nexus' own check, or refused by the shop. */
export function shopOf(d: { state: string; detail: string | null } | null | undefined, noChange = false): { shop: AdsTodayShop | null; error: string | null } {
  if (noChange) return { shop: 'skipped', error: null }
  switch (d?.state) {
    case 'delivered': return { shop: 'arrived', error: null }
    case 'pending': return { shop: 'on_its_way', error: null }
    case 'refused': return { shop: 'held', error: d.detail }
    case 'failed': return { shop: 'refused', error: d.detail }
    default: return { shop: d ? 'not_known' : null, error: d?.detail ?? null }
  }
}
/** "€0.58", "24%", "Paused": the value of an old line, back in the page's units. */
export function valueSaid(v: string | null | undefined): AdsTodayValue | null {
  const s = text(v)
  if (!s) return null
  const n = (x: string) => Number(x.replace(',', '.')), m = /^[€£$]\s*(-?\d+(?:[.,]\d+)?)$/.exec(s), c = /^(-?\d+(?:[.,]\d+)?)\s*¢$/.exec(s), p = /^\+?(-?\d+(?:[.,]\d+)?)\s*%$/.exec(s)
  return m ? money(Math.round(n(m[1]!) * 100)) : c ? money(Math.round(n(c[1]!))) : p ? percent(n(p[1]!)) : word(s)
}

/** The one order of the list: the most money first; for the same money, money that bought nothing first; then the oldest. */
export const byMoney = (a: Pick<AdsTodayAsk, 'money' | 'askedAt'>, b: Pick<AdsTodayAsk, 'money' | 'askedAt'>): number => (b.money?.cents ?? -1) - (a.money?.cents ?? -1) || Number(!!b.money?.pure) - Number(!!a.money?.pure) || a.askedAt.localeCompare(b.askedAt)
