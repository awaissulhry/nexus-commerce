/**
 * The SP Super Wizard: how a set of campaigns is cut, what each one holds, and what is sent. Pure.
 *
 * A campaign keeps its id through every change of the structure (its kind, its group of words, its match), so what the person
 * wrote in a line stays when the line comes back. The names are the ones the wizard always made (@nexus/shared/ads-sp-wizard).
 */
import { DEFAULT_CUSTOM_NAME_TOKENS, generateCampaignRows, type SpwKind } from '@nexus/shared/ads-sp-wizard'
import type { AdsStartAt } from '@nexus/shared/ads-makers'
import { readNumber, unitsOf } from '../../campaigns/_manager/format'
import { addWords, amount, bidWhy, dayWhy, goalStops, keptApart, launchBody, LEAST_BID, noPlaces, noRules, placeWhy, plan, planStops, startGoal, withStart, type BidGoal, type Block, type Match, type PlacesPct, type Plan, type Product, type Rules, type Stop } from '../_makers/plans'
import { placeStops, type PlaceFormPart } from '../_makers/common'

export type Structure = 'standard' | 'advanced' | 'custom'
export const MATCHES: ReadonlyArray<{ match: Match; word: string }> = [{ match: 'BROAD', word: 'Broad' }, { match: 'PHRASE', word: 'Phrase' }, { match: 'EXACT', word: 'Exact' }]
const matchOf = (word: string): Match => MATCHES.find((m) => m.word === word)?.match ?? 'BROAD'
export const THEMES = ['Brand', 'Competitor', 'Category'] as const
/** The groups in the words of this page; a group of the person's own is called as they called it. */
export const themeWords = (t: string): string => ({ Brand: 'My brand', Competitor: 'Rivals', Category: 'Kind of product', Other: 'Other' })[t] ?? t

export interface WordGroup { id: string; name: string; matches: Match[]; words: string[] }
export type PartKind = 'campaignType' | 'targetingType' | 'matchType' | 'keywordType' | 'asin' | 'text'
export interface NamePart { kind: PartKind; text: string }
export const PARTS: ReadonlyArray<{ value: PartKind; label: string }> = [{ value: 'campaignType', label: 'Type (SP)' }, { value: 'targetingType', label: 'Aims at (Keyword)' }, { value: 'matchType', label: 'Match' }, { value: 'keywordType', label: 'Group of words' }, { value: 'asin', label: 'Product number' }, { value: 'text', label: 'My own text' }]

// ── Nexus looks after them ───────────────────────────────────────────────────

export type BrainGoal = 'LAUNCH' | 'PROFIT' | 'BALANCED' | 'LIQUIDATE' | 'DEFEND_RANK'
export type BrainPart = 'bid' | 'budget' | 'placement' | 'rank' | 'dayparting' | 'harvest' | 'negate'
export interface Brain { goal: BrainGoal; mode: 'OFF' | 'SUGGEST' | 'AUTO'; acos: string; leastBid: string; mostBid: string; leastDay: string; mostDay: string; allDay: string; step: string; neverPause: boolean; parts: Record<BrainPart, boolean> }
export const startBrain = (): Brain => ({ goal: 'BALANCED', mode: 'SUGGEST', acos: '30', leastBid: '0.05', mostBid: '3.00', leastDay: '1', mostDay: '500', allDay: '', step: '25', neverPause: true, parts: { bid: true, budget: true, placement: true, rank: false, dayparting: false, harvest: true, negate: true } })
export function brainStops(b: Brain, currency: string): Stop[] {
  const out: Stop[] = [], bad = (id: string, words: string) => out.push({ id: `brain-${id}`, step: 'auto', words }), n = readNumber
  const acos = n(b.acos), step = n(b.step)
  if (!(acos != null && acos > 0 && acos <= 100)) bad('acos', 'The target ACoS is a number from 1 to 100')
  if (bidWhy(b.leastBid, currency) || bidWhy(b.mostBid, currency) || (n(b.leastBid) ?? 0) > (n(b.mostBid) ?? 0)) bad('bids', 'The bid limits of Nexus are not right')
  if (dayWhy(b.leastDay, currency) || dayWhy(b.mostDay, currency) || (n(b.leastDay) ?? 0) > (n(b.mostDay) ?? 0)) bad('days', 'The budget limits of Nexus are not right')
  // By itself, and nothing else holds the sum of a day: then the number has to be there.
  if (b.mode === 'AUTO' && !b.allDay.trim()) bad('all', 'On Auto, say how much all campaigns together may spend in a day')
  else if (b.allDay.trim() && dayWhy(b.allDay, currency)) bad('all', 'The most it may spend a day is not right')
  if (!(step != null && step > 0 && step <= 100)) bad('step', 'The biggest change at once is a number from 1 to 100')
  return out
}
/** `POST /autopilot-plans`: a plan for the campaigns that were made. */
export function brainPlan(b: Brain, o: { group: string; market: string; currency: string; campaignIds: readonly string[] }) {
  const cents = (v: string) => Math.round((readNumber(v) ?? 0) * unitsOf(o.currency))
  return {
    name: o.group.trim(), marketplace: o.market, productGroupName: o.group.trim(), campaignIds: [...o.campaignIds], goal: b.goal, autonomy: b.mode,
    guardrails: { targetAcosPct: readNumber(b.acos), bidMinCents: cents(b.leastBid), bidMaxCents: cents(b.mostBid), budgetMinCents: cents(b.leastDay), budgetMaxCents: cents(b.mostDay), maxDailySpendCents: b.allDay.trim() ? cents(b.allDay) : 0, rampPct: readNumber(b.step), neverPause: b.neverPause },
    modules: Object.fromEntries(Object.entries(b.parts).map(([k, on]) => [k, { on }])),
  }
}

// ── the form ─────────────────────────────────────────────────────────────────

export interface WizardForm extends PlaceFormPart {
  bid: string; day: string; structure: Structure
  kinds: { auto: boolean; words: boolean; products: boolean }
  groups: WordGroup[]; parts: NamePart[]
  apart: boolean
  /** Every campaign that was ever cut here, by its id: a line that comes back still has its words. */
  lines: Record<string, Plan>
  /** Taken off by hand. */
  gone: string[]
  places: PlacesPct; who: 'rules' | 'brain'; goal: BidGoal; rules: Rules; brain: Brain; startAt: AdsStartAt
}
const START_GROUPS = ['Brand', 'Competitor', 'Category', 'Other']
export const wizardStart = (): WizardForm => ({
  market: '', group: '', portfolio: '', products: [], bid: '', day: '', structure: 'advanced', kinds: { auto: true, words: true, products: true },
  groups: START_GROUPS.map((name) => ({ id: name.toLowerCase(), name, matches: ['BROAD'], words: [] })), parts: DEFAULT_CUSTOM_NAME_TOKENS.map((kind) => ({ kind: kind as PartKind, text: '' })),
  apart: true, lines: {}, gone: [], places: noPlaces(), who: 'rules', goal: startGoal(), rules: noRules(), brain: startBrain(), startAt: 'low',
})

interface Cut { id: string; kind: SpwKind; match: string; theme: string; name: string; words: string[] }
const clean = (s: string): string => s.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')
const AIMS: Readonly<Record<SpwKind, string>> = { auto: 'Auto', keyword: 'Keyword', pat: 'PAT' }
/** A name out of its parts, as the wizard makes it, and with a text of the person's own. */
export function partsName(group: string, parts: readonly NamePart[], c: Pick<Cut, 'kind' | 'match' | 'theme'>, asin: string): string {
  const word = (p: NamePart): string => p.kind === 'campaignType' ? 'SP' : p.kind === 'targetingType' ? AIMS[c.kind] : p.kind === 'matchType' ? (c.kind === 'keyword' ? c.match : '') : p.kind === 'keywordType' ? (c.kind === 'keyword' ? c.theme : '') : p.kind === 'asin' ? asin : p.text.trim()
  return [group.trim() || 'Campaign', ...parts.map(word).filter(Boolean)].join('-')
}
/** The campaigns of the structure, in their order. */
export function cuts(f: Pick<WizardForm, 'structure' | 'group' | 'kinds' | 'groups' | 'parts' | 'products'>): Cut[] {
  if (f.structure !== 'custom') return generateCampaignRows(f.group, f.structure, [], []).map((r) => ({ id: r.kind === 'keyword' ? `kw-${clean(r.keywordType)}-${clean(r.matchType)}` : r.kind, kind: r.kind, match: r.matchType, theme: r.keywordType, name: r.name, words: [] }))
  const asin = f.products[0]?.asin ?? '', name = (c: Pick<Cut, 'kind' | 'match' | 'theme'>) => partsName(f.group, f.parts, c, asin), out: Cut[] = []
  const put = (c: Omit<Cut, 'name'>) => out.push({ ...c, name: name(c) })
  if (f.kinds.auto) put({ id: 'auto', kind: 'auto', match: 'Auto', theme: '-', words: [] })
  if (f.kinds.words) for (const g of f.groups) for (const m of MATCHES) if (g.matches.includes(m.match)) put({ id: `own-${g.id}-${clean(m.word)}`, kind: 'keyword', match: m.word, theme: g.name.trim() || 'Group', words: g.words })
  if (f.kinds.products) put({ id: 'pat', kind: 'pat', match: 'PAT', theme: '-', words: [] })
  return out
}
const JOB: Readonly<Record<SpwKind, string>> = { auto: 'Amazon finds the searches', keyword: 'Its words', pat: 'On the pages of others' }
/** The campaigns as they stand: the cut of today, with what the person wrote in each line. */
export function wizardPlans(f: WizardForm): Plan[] {
  const plans = cuts(f).filter((c) => !f.gone.includes(c.id)).map((c): Plan => {
    const was = f.lines[c.id], base = was ?? plan({ id: c.id, kind: c.kind, name: c.name, match: c.match, theme: c.theme, job: JOB[c.kind], bid: f.bid, budget: f.day })
    // The words of a group stand in all its campaigns; more of its own can stand beside them.
    const words = addWords(c.words.map((text) => ({ text, match: matchOf(c.match), bid: '' })), base.words)
    return { ...base, kind: c.kind, match: c.match, theme: c.theme, name: base.ownName ? base.name : c.name, words }
  })
  return keptApart(plans, f.apart)
}
/** Write into some lines. What "keep them apart" blocks is worked out again each time and never kept. */
export function withLines(f: WizardForm, ids: readonly string[], change: (p: Plan) => Partial<Plan>): Partial<WizardForm> {
  const on = new Set(ids), lines = { ...f.lines }
  for (const p of wizardPlans(f)) if (on.has(p.id)) { const next = { ...p, ...change(p) }; lines[p.id] = { ...next, blocks: next.blocks.filter((b) => !b.auto), words: next.words } }
  return { lines }
}
/** One bid or budget for all: also for the lines that were written in. */
export const wizardNumbers = (f: WizardForm, n: { bid?: string; day?: string }): Partial<WizardForm> => ({ ...(n.bid !== undefined ? { bid: n.bid } : {}), ...(n.day !== undefined ? { day: n.day } : {}), lines: Object.fromEntries(Object.entries(f.lines).map(([id, p]) => [id, { ...p, ...(n.bid !== undefined ? { bid: n.bid } : {}), ...(n.day !== undefined ? { budget: n.day } : {}) }])) })
export const wizardRules = (f: WizardForm): Rules => withStart(f.rules, wizardPlans(f))
export const byBrain = (f: Pick<WizardForm, 'who' | 'structure'>): boolean => f.who === 'brain' && f.structure !== 'custom'
export const wizardBody = (f: WizardForm) => launchBody({ maker: 'super-wizard', market: f.market, group: f.group, portfolioId: f.portfolio, products: f.products, plans: wizardPlans(f), places: f.places, rules: wizardRules(f), goal: f.goal, brain: byBrain(f), startAt: f.startAt })
export function wizardStops(f: WizardForm, currency: string): Stop[] {
  const out = [...placeStops(f, 'who', 'Give the group a name'), ...planStops(wizardPlans(f), currency, 'setup')]
  if ([f.places.top, f.places.rest, f.places.page].some(placeWhy)) out.push({ id: 'places', step: 'auto', words: 'A place takes a whole number from 0 to 900' })
  return [...out, ...(byBrain(f) ? brainStops(f.brain, currency) : goalStops(f.goal, currency, 'auto'))]
}

// ── many lines together ──────────────────────────────────────────────────────

/** "10" makes every bid 10% higher, "-10" lower; never under the lowest one. */
export const bidBy = (bid: string, pct: number): string => { const b = amount(bid); return b == null ? bid : Math.max(LEAST_BID, Math.round(b * (1 + pct / 100) * 100) / 100).toFixed(2) }
export interface NewNames { front: string; behind: string; from: string; to: string }
export const newName = (name: string, n: NewNames): string => `${n.front}${n.from ? name.split(n.from).join(n.to) : name}${n.behind}`
export const moreBlocks = (p: Plan, words: readonly string[], match: Block['match']): Block[] => addWords(p.blocks, words.map((text): Block => ({ text, match })))
export const moreWords = (p: Plan, words: readonly string[]): Plan['words'] => (p.kind === 'keyword' ? addWords(p.words, words.map((text) => ({ text, match: matchOf(p.match), bid: '' }))) : p.words)
export const moreProducts = (have: readonly Product[], more: readonly Product[]): Product[] => [...have, ...more.filter((m) => !have.some((h) => h.id === m.id))]
/** Which lines a word of the menu "Tick…" means. */
export const TICKS: ReadonlyArray<{ id: string; label: string; is: (p: Plan) => boolean }> = [{ id: 'all', label: 'All', is: () => true }, { id: 'words', label: 'With words', is: (p) => p.kind === 'keyword' }, { id: 'auto', label: 'Automatic', is: (p) => p.kind === 'auto' }, { id: 'pat', label: 'Products', is: (p) => p.kind === 'pat' }, ...MATCHES.map((m) => ({ id: m.match, label: m.word, is: (p: Plan) => p.kind === 'keyword' && p.match === m.word }))]
