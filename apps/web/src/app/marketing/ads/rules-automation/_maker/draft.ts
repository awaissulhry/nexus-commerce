/**
 * What is on the page "New rule" / "Change rule", and what a save sends. Pure, tested in Node.
 *
 *   newDraft        a new rule, with the start values of its kind
 *   draftOf         a stored rule as the page holds it: every field it has, also the ones the page does not show
 *   bodyOf          the body of the save. The names and the meanings are the ones stored rules have, so a rule that is
 *                   opened and saved without a change goes back as it came (draft.vitest.test.ts holds the bodies)
 *   templateOf      the checks, what happens then, the days and the time, for "Save as template"
 *
 * Numbers stay as they are typed; `readRuleNumbers` reads and holds them to the server's bounds, for the save and for
 * the red sentences alike.
 */
import { PC_TRUTH_EXCLUDE, pcDefaultCondition, pcDefaultGroup, pcWindowLabel } from '../_shared/PerformanceCriteria'
import { storedBelt, scopeForSave, type RuleControl } from '../_shared/ruleBuilderSave'
import { EVERY_TICK, frequencyAsRun, normalizeDecimalText, readRuleNumbers, scheduleToSave, type RuleNumbers } from '../_shared/ruleBuilderValues'
import { newWindow, storedWindow, templateGroups, windowOf, windowToSave } from '../_shared/ruleBuilderWindow'
import { ruleTypeBySlug } from '../_shared/ruleTypes'
import { formOfSaved, formOfStarter, stopWastePayload, type Starter as WasteStarter, type StopWasteForm } from '../_shared/builder/stopWasteSectionModel'
import { KINDS, actOf, type RuleKind, type Starter } from './kinds'
import { beltFor, modeOf, type Mode } from './mode'

/** One check. `field` is the engine's own name of a rule Nexus made: it travels with the check, so that the check stays on the same thing. */
export interface Check { metric: string; op: string; value: string; scope?: string; field?: string }
/** One part: when all its checks fit, then `op`. */
export interface Part { key: number; checks: Check[]; op: string; value: string; place: string }
export interface DraftCampaign { id: string; name: string; marketplace: string | null; adProduct: string; targetingType: string; dailyBudget: number | null }
export type MatchKey = 'E' | 'P' | 'product'
export interface DraftGroup {
  id: string; name: string; campaignId: string; campaignName: string | null; status: string; adProduct: string | null; portfolioId: string | null
  look: boolean; types: { P: boolean; E: boolean; product: boolean }
  /** Its pathway is stopped on the page of the ad groups: it stays so. */
  paused: boolean
}
/** From some ad groups to others (harvest); a negative rule has one. */
export interface DraftPath { key: number; groups: DraftGroup[] }
export interface Term { term: string; op: string }
export type BidMode = 'cpc' | 'cpcPlus' | 'adGroupDefault' | 'fixed'
export type NegationLevel = 'adgroup' | 'campaign' | 'both'
export interface Numbers {
  low: string; high: string
  /** The three limits of a day. */
  things: string; writes: string; spend: string
  bidValue: string; protect: string; every: string
}
export interface Rhythm { frequency: string; interval: string; onDay: string; time: string; timezone: string }

/** A rule Nexus made: 'criteria' = its checks can change, 'meta' = not even those (one is not on this page). */
export interface Closed { level: 'criteria' | 'meta'; blockers: string[]; does: string[]; unknown: string[]; waste: StopWasteForm | null; /** It works in one campaign, portfolio or product only. */ only: 'campaign' | 'portfolio' | 'product' | null; /** What this kind always asks for holds for it, too. */ floor: boolean }
/** What the rule had when it was opened, for the parts of a save that depend on it. */
export interface Was { id: string; mode: Mode; belt: RuleControl | null; market: string; harvestAuto: unknown; createdAt: string | null }

export interface RuleDraft {
  kind: RuleKind
  name: string
  /** '' = all markets. */
  market: string
  campaigns: DraftCampaign[]
  paths: DraftPath[]
  parts: Part[]
  numbers: Numbers
  days: string
  rhythm: Rhythm
  mode: Mode
  dedupe: boolean
  negateInSource: boolean
  bidMode: BidMode
  brand: string[]
  competitorOnly: boolean
  terms: Term[]
  protectConverting: boolean
  negationLevel: NegationLevel
  waste: StopWasteForm
  /** A list of campaigns the rule carries that this page has no field for (the autopilot's rules): it is not saved over. */
  onlyCampaignIds: string[]
  /** It was stored without a time: "every 15 minutes" is then one of the choices. */
  openedOnTick: boolean
  closed: Closed | null
  was: Was | null
  /** The most it may add in a day was taken out of the answer: this person may not see it. The save is held (problems.ts). */
  blind?: true
}

let nextKey = 1
export const newKey = (): number => nextKey++
/** Used until the server's own start values are read (they are the same; money comes from the server). */
export const WASTE_FALLBACK: readonly WasteStarter[] = [
  { kind: 'NEGATE_TERM', windowDays: 60, minClicks: 20, cpaMultiple: 1.5 },
  { kind: 'PAUSE_KEYWORD', windowDays: 60, minClicks: 20, cpaMultiple: 2 },
]

export const partsOf = (s: Starter): Part[] => [{ key: newKey(), checks: s.checks.map((c) => ({ ...c })), op: s.act?.op ?? 'set', value: s.act?.value ?? '', place: s.act?.place ?? 'tos' }]

/** The lowest and the highest a new rule starts with. They are limits on every change, so a tighter one can move things by itself: see Limits. */
export const START_LIMITS: Record<'bid' | 'budget' | 'place', { low: string; high: string }> = { bid: { low: '0.05', high: '' }, budget: { low: '1', high: '' }, place: { low: '0', high: '900' } }

export function newDraft(kind: RuleKind, market = ''): RuleDraft {
  const k = KINDS[kind], first = k.starters[0]
  const limits = k.moves === 'bid' || k.moves === 'budget' || k.moves === 'place' ? START_LIMITS[k.moves] : { low: '', high: '' }
  return {
    kind, name: '', market, campaigns: [], paths: [{ key: newKey(), groups: [] }], parts: partsOf(first),
    numbers: { low: limits.low, high: limits.high, things: '10', writes: '', spend: '100.00', bidValue: '', protect: '30', every: '' },
    days: first.days ?? newWindow(kind),
    rhythm: { frequency: 'Daily', interval: 'Weeks', onDay: 'Monday', time: '06:00', timezone: 'cet' },
    mode: 'ASK', dedupe: true, negateInSource: kind === 'keyword-harvesting', bidMode: 'cpc', brand: [], competitorOnly: false, terms: [],
    protectConverting: true, negationLevel: 'adgroup', waste: formOfStarter(WASTE_FALLBACK[0]),
    onlyCampaignIds: [], openedOnTick: false, closed: null, was: null,
  }
}

// ── a stored rule ───────────────────────────────────────────────────────────────────────────────────────────────────

/** GET /advertising/automation-rules/:id */
export interface StoredRule {
  id: string; name?: string | null; trigger?: string; enabled?: boolean; autonomyLevel?: string | null; dryRun?: boolean; createdAt?: string
  scopeMarketplace?: string | null; maxDailyAdSpendCentsEur?: number | null; maxWritesPerDay?: number | null; maxExecutionsPerDay?: number | null
  scopeCampaignId?: string | null; scopePortfolioId?: string | null; scopeProductId?: string | null
  conditions?: unknown; actions?: unknown
}
export interface StoredAnswer {
  rule: StoredRule
  /** Only for a rule Nexus made: its checks in the words of the page, and how much of it can be saved. */
  builderView?: { slug: string | null; groups?: Array<{ conditions: Check[] }>; actionSummary?: string[]; editLevel?: 'full' | 'criteria' | 'meta'; blockers?: string[]; unmappedFields?: string[] } | null
}

type Loose = Record<string, unknown>
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const text = (v: unknown, d = ''): string => (v == null ? d : String(v))
const checkOf = (raw: unknown): Check => { const c = obj(raw); return { ...(c as unknown as Check), metric: text(c.metric), op: text(c.op, 'gte'), value: text(c.value) } }
const checksOf = (kind: RuleKind, raw: unknown): Check[] => { const cs = list(raw).map(checkOf); return cs.length ? cs : [{ ...pcDefaultCondition(kind) }] }
/** A rule stored without any part opens on the checks its kind falls back to; a save then writes them. */
const noParts = (kind: RuleKind): Part[] => [{ key: newKey(), checks: checksOf(kind, pcDefaultGroup(kind).conditions), op: 'set', value: '', place: 'tos' }]
const BID_MODES: readonly BidMode[] = ['cpc', 'cpcPlus', 'adGroupDefault', 'fixed']

const groupOf = (raw: unknown): DraftGroup => {
  const g = obj(raw), t = g.types ? obj(g.types) : { P: true, E: true, product: false }
  return {
    id: text(g.id), name: text(g.name, text(g.id)), campaignId: text(g.campaignId), campaignName: g.campaignName == null ? null : text(g.campaignName), status: text(g.status, 'ENABLED'),
    adProduct: g.adProduct == null ? null : text(g.adProduct), portfolioId: g.portfolioId == null ? null : text(g.portfolioId), look: g.look !== false, types: t as unknown as DraftGroup['types'], paused: g.paused === true,
  }
}

/** The server's short line about what a rule does, without its signs. */
const doesWords = (s: string): string => (/^notify operator$/i.test(s.trim()) ? 'Send you a note' : s.replace(/\b(by|to) \+/g, '$1 '))

export function draftOf(kind: RuleKind, answer: StoredAnswer): RuleDraft {
  const { rule } = answer, k = KINDS[kind], d = newDraft(kind), a = obj(list(rule.actions)[0]), n = d.numbers
  const was: Was = { id: rule.id, mode: modeOf(rule), belt: storedBelt(rule), market: rule.scopeMarketplace || '', harvestAuto: a.harvestAuto ?? null, createdAt: rule.createdAt ?? null }
  d.was = was; d.name = rule.name ?? ''; d.market = was.market; d.mode = was.mode
  if (rule.maxDailyAdSpendCentsEur != null) n.spend = (rule.maxDailyAdSpendCentsEur / 100).toFixed(2)
  // Not there at all: the start value of a new rule would stand in for the real one, and a save would write it.
  else if (rule.maxDailyAdSpendCentsEur === undefined) { d.blind = true; n.spend = '' }
  if (rule.maxWritesPerDay != null) n.writes = String(rule.maxWritesPerDay)
  if (rule.maxExecutionsPerDay != null) n.things = String(rule.maxExecutionsPerDay)
  // A stored rule starts from what is stored, not from the first ready rule. These are the start values of a rule whose field is missing.
  d.days = newWindow(kind); d.negateInSource = false; d.rhythm.time = '00:00'

  const view = answer.builderView
  if (view) {
    d.parts = view.groups?.length ? view.groups.map((g) => ({ key: newKey(), checks: checksOf(kind, g.conditions), op: 'set', value: '', place: 'tos' })) : noParts(kind)
    d.closed = { level: view.editLevel === 'criteria' ? 'criteria' : 'meta', blockers: view.blockers ?? [], does: (view.actionSummary ?? []).map(doesWords), unknown: view.unmappedFields ?? [], waste: a.stopWaste ? formOfSaved(a.stopWaste, true) : null, only: rule.scopeCampaignId ? 'campaign' : rule.scopePortfolioId ? 'portfolio' : rule.scopeProductId ? 'product' : null, floor: rule.trigger === TRIGGER[kind] }
    d.rhythm.frequency = EVERY_TICK; d.openedOnTick = true
    return d
  }

  const parts = list(rule.conditions).map(obj)
  d.parts = parts.length
    ? parts.map((c) => { const then = obj(c.action); return { key: newKey(), checks: checksOf(kind, c.conditions), op: text(then.op, 'set'), value: text(then.value), place: text(then.placeTarget, 'tos') } })
    : noParts(kind)
  d.dedupe = a.dedupe !== false
  if (typeof a.negateInSource === 'boolean') d.negateInSource = a.negateInSource
  const bid = obj(a.bid)
  d.bidMode = BID_MODES.includes(bid.mode as BidMode) ? (bid.mode as BidMode) : 'cpc'
  if (bid.value != null && String(bid.value).trim() !== '') n.bidValue = String(bid.value)
  const filters = obj(a.filters)
  d.brand = list(filters.brandExclude).flatMap((w) => String(w).split(/[\n,]/)).map((w) => w.trim()).filter(Boolean)
  if (typeof filters.competitorOnly === 'boolean') d.competitorOnly = filters.competitorOnly
  d.terms = list(a.searchTerms) as Term[]
  if (typeof a.protectConverting === 'boolean') d.protectConverting = a.protectConverting
  if (a.protectDays != null) n.protect = String(a.protectDays)
  if (a.negationLevel) d.negationLevel = a.negationLevel as NegationLevel
  if (kind === 'negative-targeting') d.waste = formOfSaved(a.stopWaste, true) ?? d.waste
  d.campaigns = list(a.campaigns).map(obj).map((c) => ({ id: text(c.id), name: text(c.name, text(c.id)), marketplace: c.marketplace == null ? null : text(c.marketplace), targetingType: text(c.targetingType, 'MANUAL'), adProduct: text(c.adProduct, 'SP'), dailyBudget: c.dailyBudget != null ? Number(c.dailyBudget) : null }))
  const [low, high] = k.moves === 'budget' ? [a.budgetFloor, a.budgetCeiling] : k.moves === 'place' ? [a.placeFloor, a.placeCeiling] : k.moves === 'bid' ? [a.bidFloor, a.bidCeiling] : [null, null]
  if (low != null) n.low = String(low)
  if (high != null) n.high = String(high)
  d.days = storedWindow(a) ?? d.days
  const s = obj(a.schedule)
  d.rhythm = { frequency: frequencyAsRun(a.schedule), interval: text(s.interval || 'Weeks'), onDay: text(s.onDay || 'Monday'), time: text(s.time || '00:00'), timezone: text(s.timezone || 'cet') }
  d.openedOnTick = d.rhythm.frequency === EVERY_TICK
  if (s.everyN != null) n.every = String(s.everyN)
  const maps = list(a.mappings).map(obj)
  if (maps.length) d.paths = maps.map((m) => ({ key: newKey(), groups: list(m.groups).map(groupOf) }))
  if (k.groups && !d.paths.some((p) => p.groups.length)) d.onlyCampaignIds = list(a.campaignIds).map(String)
  return d
}

// ── the numbers, and the body of a save ─────────────────────────────────────────────────────────────────────────────

const flags = (kind: RuleKind) => { const m = KINDS[kind].moves; return { budget: m === 'budget', placement: m === 'place', bidLike: m === 'bid', negative: m === 'negative', harvest: m === 'harvest' } }
/** Every typed number, read the way the server reads it, and why it cannot be saved. */
export function numbersOf(d: RuleDraft): RuleNumbers {
  const n = d.numbers, f = flags(d.kind)
  return readRuleNumbers(
    { budgetFloor: f.budget ? n.low : '', budgetCeiling: f.budget ? n.high : '', placeFloor: f.placement ? n.low : '', placeCeiling: f.placement ? n.high : '', bidFloor: f.bidLike ? n.low : '', bidCeiling: f.bidLike ? n.high : '', maxAdSpend: n.spend, maxWrites: n.writes, maxExecs: n.things, protectDays: n.protect, everyN: n.every, harvestBid: n.bidValue },
    { locked: d.closed != null, ...f, harvestBidMode: d.bidMode, customFrequency: d.rhythm.frequency === 'Custom' },
  )
}

/** Whose turn it is, as the first action carries it: 'manual' asks at any level. It moves only with the mode. */
export function beltOf(d: Pick<RuleDraft, 'mode' | 'was'>): RuleControl {
  const changed = !d.was || d.mode !== d.was.mode
  return (changed ? beltFor(d.mode) : null) ?? d.was?.belt ?? (d.mode === 'AUTO' ? 'automate' : 'manual')
}

const sent = (checks: readonly Check[]) => checks.map((c) => ({ ...c, value: normalizeDecimalText(c.value) }))
export const conditionsOf = (d: RuleDraft): Loose[] => d.parts.map((p) => ({
  match: 'all', lookback: pcWindowLabel(d.kind), exclude: PC_TRUTH_EXCLUDE, conditions: sent(p.checks),
  ...(KINDS[d.kind].groups || d.closed ? {} : { action: { op: p.op, value: normalizeDecimalText(p.value), ...(d.kind === 'placement' ? { placeTarget: p.place } : {}) } }),
}))

export function actionsOf(d: RuleDraft): Loose[] {
  const v = numbersOf(d).values, f = flags(d.kind), waste = f.negative ? stopWastePayload(d.waste) : null
  return [{
    type: d.kind, control: beltOf(d), dedupe: d.dedupe, negateInSource: d.negateInSource,
    bid: { mode: d.bidMode, value: normalizeDecimalText(d.numbers.bidValue) },
    filters: { brandExclude: d.brand, competitorOnly: d.competitorOnly },
    searchTerms: d.terms,
    schedule: scheduleToSave({ frequency: d.rhythm.frequency, everyN: normalizeDecimalText(d.numbers.every), interval: d.rhythm.interval, onDay: d.rhythm.onDay, time: d.rhythm.time, timezone: d.rhythm.timezone }),
    ...(f.negative ? { protectConverting: d.protectConverting, protectDays: v.protectDays, negationLevel: d.negationLevel } : {}),
    ...(waste ? { stopWaste: waste } : {}),
    ...(KINDS[d.kind].groups ? {} : { campaigns: d.campaigns.map((c) => ({ id: c.id, name: c.name, marketplace: c.marketplace, adProduct: c.adProduct, targetingType: c.targetingType, dailyBudget: c.dailyBudget })) }),
    ...(f.budget ? { budgetFloor: v.budgetFloor, budgetCeiling: v.budgetCeiling } : {}),
    ...(f.placement ? { placeFloor: v.placeFloor, placeCeiling: v.placeCeiling } : {}),
    ...(f.bidLike ? { bidFloor: v.bidFloor, bidCeiling: v.bidCeiling } : {}),
    ...windowToSave(d.kind, d.days),
    mappings: d.paths.map((p) => ({ groups: p.groups.map(({ paused, ...g }) => ({ ...g, ...(paused ? { paused: true } : {}) })) })),
    // The mark of a person's own Auto goes with Auto only: sent with a lower mode it would wait there for a later Auto that nobody picked.
    ...(f.harvest && d.mode === 'AUTO' && d.was?.harvestAuto ? { harvestAuto: d.was.harvestAuto } : {}),
  }]
}

const TRIGGER: Record<RuleKind, string> = {
  'negative-targeting': 'SEARCH_TERM_WASTING', 'keyword-harvesting': 'SEARCH_TERM_CONVERTING', bid: 'TARGET_PERFORMANCE', budget: 'CAMPAIGN_PERFORMANCE_BUDGET',
  placement: 'CAMPAIGN_PERFORMANCE_BUDGET', sov: 'SOV_BID', 'keyword-tracker': 'KEYWORD_RANK_BID',
}
export function bodyOf(d: RuleDraft): Loose {
  const { caps } = numbersOf(d)
  // A rule Nexus made: only what this page really owns. Its action is never sent, so it stays as it is.
  if (d.closed) return {
    name: d.name.trim(),
    ...(d.closed.level === 'criteria' ? { conditions: conditionsOf(d) } : {}),
    ...Object.fromEntries(Object.entries(caps).filter(([, v]) => v != null)),
    ...(d.market !== d.was?.market ? { scopeMarketplace: scopeForSave(d.market) } : {}),
  }
  return {
    name: d.name.trim(), description: `${ruleTypeBySlug(d.kind)?.label ?? 'Rule'} — ${d.was ? 'edited' : 'created'} in Rule Builder`, trigger: TRIGGER[d.kind],
    conditions: conditionsOf(d), actions: actionsOf(d), ...caps, scopeMarketplace: scopeForSave(d.market),
  }
}

// ── templates ───────────────────────────────────────────────────────────────────────────────────────────────────────

export function templateOf(d: RuleDraft): Loose {
  return {
    conditions: templateGroups(d.kind, d.parts.map((p) => ({ conditions: p.checks, budgetOp: p.op, budgetValue: p.value, placeTarget: p.place }))),
    ...windowToSave(d.kind, d.days), lookback: pcWindowLabel(d.kind), exclude: PC_TRUTH_EXCLUDE,
    schedule: scheduleToSave({ ...d.rhythm, everyN: d.numbers.every }),
    more: { low: d.numbers.low, high: d.numbers.high, things: d.numbers.things, writes: d.numbers.writes, spend: d.numbers.spend, ...(KINDS[d.kind].groups ? { bidMode: d.bidMode, bidValue: d.numbers.bidValue, protect: d.numbers.protect, dedupe: d.dedupe, negateInSource: d.negateInSource, protectConverting: d.protectConverting, negationLevel: d.negationLevel, terms: d.terms, brand: d.brand, competitorOnly: d.competitorOnly } : {}) },
  }
}
const MORE_NUMBERS = ['low', 'high', 'things', 'writes', 'spend', 'bidValue', 'protect'] as const
/**
 * A template on this rule: its parts, days, limits and time. The campaigns and the mode of the rule stay. A template of
 * the page before this one has no `more`: then the limits of the rule stay, too.
 */
export function withTemplate(d: RuleDraft, payload: unknown): RuleDraft {
  const p = obj(payload), parts = list(p.conditions).map(obj), s = obj(p.schedule), m = obj(p.more)
  const typed = Object.fromEntries(MORE_NUMBERS.filter((x) => typeof m[x] === 'string').map((x) => [x, m[x] as string]))
  return {
    ...d,
    ...(BID_MODES.includes(m.bidMode as BidMode) ? { bidMode: m.bidMode as BidMode } : {}), ...(m.negationLevel ? { negationLevel: m.negationLevel as NegationLevel } : {}),
    ...(typeof m.dedupe === 'boolean' ? { dedupe: m.dedupe } : {}), ...(typeof m.negateInSource === 'boolean' ? { negateInSource: m.negateInSource } : {}), ...(typeof m.protectConverting === 'boolean' ? { protectConverting: m.protectConverting } : {}),
    ...(Array.isArray(m.terms) ? { terms: m.terms as Term[] } : {}), ...(Array.isArray(m.brand) ? { brand: m.brand.map(String) } : {}), ...(typeof m.competitorOnly === 'boolean' ? { competitorOnly: m.competitorOnly } : {}),
    ...(parts.length ? { parts: parts.map((c) => { const then = obj(c.action); return { key: newKey(), checks: checksOf(d.kind, c.conditions), op: text(then.op, 'set'), value: text(then.value), place: text(then.placeTarget, 'tos') } }) } : {}),
    days: storedWindow(p) ?? d.days,
    rhythm: { ...d.rhythm, ...(s.frequency ? { frequency: frequencyAsRun(s) } : {}), ...Object.fromEntries((['interval', 'onDay', 'time', 'timezone'] as const).filter((x) => s[x]).map((x) => [x, text(s[x])])) },
    numbers: { ...d.numbers, ...typed, ...(s.everyN != null ? { every: text(s.everyN) } : {}) },
  }
}

// ── small helpers of the page ───────────────────────────────────────────────────────────────────────────────────────

/** The words of one list ("must contain" or "must not"), kept in the order they were typed; the other list is not moved. */
export function withTerms(terms: readonly Term[], op: 'contains' | 'not', words: readonly string[]): Term[] {
  const want = new Set(words)
  const kept = terms.filter((t) => t.op !== op || want.has(t.term)), have = new Set(kept.filter((t) => t.op === op).map((t) => t.term))
  return [...kept, ...words.filter((w) => !have.has(w)).map((term) => ({ term, op }))]
}
export const windowDays = (d: Pick<RuleDraft, 'kind' | 'days'>): number => windowOf(d.kind, d.days)
export const allGroups = (d: Pick<RuleDraft, 'paths'>): DraftGroup[] => d.paths.flatMap((p) => p.groups)
export const makes = (g: DraftGroup): boolean => g.types.E || g.types.P || g.types.product
/** Does the picked action need a number? */
export const needsValue = (d: RuleDraft, p: Part): boolean => !KINDS[d.kind].groups && !d.closed && actOf(KINDS[d.kind], p.op).unit !== 'none'
/** Two drafts are the same when a save of them would be, and the page shows the same mode. */
export const sameDraft = (a: RuleDraft, b: RuleDraft): boolean => JSON.stringify([bodyOf(a), a.mode, a.numbers, a.waste]) === JSON.stringify([bodyOf(b), b.mode, b.numbers, b.waste])
