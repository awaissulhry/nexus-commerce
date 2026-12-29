/**
 * The campaigns that a maker of Sponsored Products will build, as its form holds them, and the request that builds them. Pure.
 *
 * One shape for Simple, Quick, Guided and the Super Wizard: they send the same request (`campaign-builder/sp-super-wizard/launch`)
 * and differ only in which campaigns they begin with. Numbers are kept as the person typed them; an empty or a wrong one is a
 * stop with words, never a number that Nexus picked behind their back.
 */
import { AUTO_GROUP_MULT, applyAutoNegatives, type AutoGroupKey, type NegKeyword, type SpwKind } from '@nexus/shared/ads-sp-wizard'
import type { AdsMaker, AdsStartAt } from '@nexus/shared/ads-makers'
import { pcDefaultGroup } from '../../rules-automation/_shared/PerformanceCriteria'
import { money, readNumber, unitsOf } from '../../campaigns/_manager/format'

export interface Product { id: string; name: string; sku: string; asin: string; imageUrl: string | null; parentId: string | null; stock: number | null }
export type Match = 'BROAD' | 'PHRASE' | 'EXACT'
export const MATCH_WORDS: Readonly<Record<Match, string>> = { EXACT: 'Exact', PHRASE: 'Phrase', BROAD: 'Broad' }
export interface Word { text: string; match: Match; bid: string }
export interface Block { text: string; match: 'EXACT' | 'PHRASE'; /** Set by "keep them apart", not by hand. */ auto?: true }
export interface AutoGroup { key: AutoGroupKey; on: boolean; /** '' = follows the start bid of its campaign. */ bid: string }

export interface Plan {
  id: string
  kind: SpwKind
  name: string
  /** The person wrote the name; it does not follow the name of the group any more. */
  ownName?: true
  /** '' = it follows the name of its campaign. */
  groupName: string
  /** "Broad", "Exact", "Broad & Phrase & Exact" (each word in all three), "Auto", "PAT": the words the request takes. */
  match: string
  /** Which words belong here: "Brand", "Category", or a name of the person's own. */
  theme: string
  /** What it is for, in a few words. */
  job: string
  bid: string
  budget: string
  words: Word[]
  products: Product[]
  blocks: Block[]
  blockProducts: Product[]
  auto: AutoGroup[]
}

export const AUTO_WORDS: ReadonlyArray<{ key: AutoGroupKey; label: string; says: string }> = [
  { key: 'CLOSE_MATCH', label: 'Close match', says: 'Searches close to your product' },
  { key: 'LOOSE_MATCH', label: 'Loose match', says: 'Searches a little like it' },
  { key: 'SUBSTITUTES', label: 'Similar products', says: 'Pages of products like yours' },
  { key: 'COMPLEMENTS', label: 'Products bought with it', says: 'Pages of products that people buy with yours' },
]
export const autoGroups = (): AutoGroup[] => AUTO_WORDS.map(({ key }) => ({ key, on: true, bid: '' }))
/** The bid of one automatic group: its own, or its part of the start bid of the campaign. */
export function autoBid(g: AutoGroup, planBid: string): number | null {
  const own = readNumber(g.bid)
  if (own != null) return own > 0 ? own : null
  const base = readNumber(planBid)
  return base ? Math.max(0.02, Math.round(base * AUTO_GROUP_MULT[g.key] * 100) / 100) : null
}

export const plan = (p: Pick<Plan, 'id' | 'kind' | 'name' | 'match' | 'job'> & Partial<Plan>): Plan =>
  ({ groupName: '', theme: '-', bid: '', budget: '', words: [], products: [], blocks: [], blockProducts: [], auto: p.kind === 'auto' ? autoGroups() : [], ...p })

/** The four of Quick, Guided and Simple. The ids are the ones the rules of the request name their sources by. */
export const FOUR: ReadonlyArray<{ id: string; role: string; kind: SpwKind; match: string; job: string }> = [
  { id: 'q-auto', role: 'Auto', kind: 'auto', match: 'Auto', job: 'Finds new searches for you' },
  { id: 'q-research', role: 'Research', kind: 'keyword', match: 'Broad', job: 'Tries words in every order' },
  { id: 'q-performance', role: 'Performance', kind: 'keyword', match: 'Exact', job: 'Only words that sold' },
  { id: 'q-product-target', role: 'Product Target', kind: 'pat', match: 'PAT', job: 'Pages of products like yours' },
]
export const fourName = (group: string, role: string): string => `${group.trim() || 'Campaign'} - ${role}`
export const fourPlans = (group: string, bid: string, budget: string): Plan[] => FOUR.map((f) => plan({ ...f, name: fourName(group, f.role), bid, budget }))

/** The name of a group changed: every campaign takes it, unless the person gave it a name of its own. */
export const renamed = (plans: readonly Plan[], nameOf: (p: Plan) => string): Plan[] => plans.map((p) => (p.ownName ? p : { ...p, name: nameOf(p) }))

export const KIND_WORDS: Readonly<Record<SpwKind, string>> = { auto: 'Automatic', keyword: 'Keywords', pat: 'Products' }
/** "Automatic", "Broad", "Products": the small word under the name. */
export const matchWords = (p: Pick<Plan, 'kind' | 'match'>): string => (p.kind !== 'keyword' ? KIND_WORDS[p.kind] : p.match === 'Broad & Phrase & Exact' ? 'Broad, phrase and exact' : p.match)

// ── what is right and what is not ────────────────────────────────────────────

/** Something that has to be repaired before the start. `step`: where on the page. */
export interface Stop { id: string; words: string; step?: string }

/** The least that Amazon takes in this currency: two cents a click, one a day. */
export const LEAST_BID = 0.02, LEAST_DAY = 1
export const amount = (text: string): number | null => { const n = readNumber(text); return n != null && n > 0 ? n : null }
/** "-20", "+10", "−5,5": up or down by so much; null when it is no number. */
export const signed = (text: string): number | null => { const t = text.trim(), down = /^[-−–]/.test(t), n = readNumber(t.replace(/^[-−–+]\s*/, '')); return n == null ? null : down ? -n : n }
const names = (list: readonly string[]): string => (list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.join(', '))

/** Why a bid or a budget cannot go; null when it can. */
export const bidWhy = (text: string, currency: string, least = LEAST_BID): string | null => ((amount(text) ?? 0) >= least ? null : `At least ${money(Math.round(least * unitsOf(currency)), currency)}`)
export const dayWhy = (text: string, currency: string): string | null => ((amount(text) ?? 0) >= LEAST_DAY ? null : `At least ${money(LEAST_DAY * unitsOf(currency), currency)} a day`)

export function planStops(plans: readonly Plan[], currency: string, step: string): Stop[] {
  const out: Stop[] = [], say = (id: string, bad: readonly Plan[], words: (n: string) => string) => { if (bad.length) out.push({ id, step, words: words(names(bad.map((p) => p.name || 'a campaign'))) }) }
  if (!plans.length) return [{ id: 'none', step, words: 'No campaign to build yet' }]
  say('name', plans.filter((p) => !p.name.trim()), () => 'Every campaign needs a name')
  say('bid', plans.filter((p) => bidWhy(p.bid, currency)), (n) => `The lowest bid is ${money(Math.round(LEAST_BID * unitsOf(currency)), currency)}: ${n}`)
  say('budget', plans.filter((p) => dayWhy(p.budget, currency)), (n) => `The lowest budget is ${money(LEAST_DAY * unitsOf(currency), currency)} a day: ${n}`)
  say('words', plans.filter((p) => p.words.some((w) => w.bid.trim() !== '' && bidWhy(w.bid, currency))), (n) => `A keyword has no right bid: ${n}`)
  say('auto', plans.filter((p) => p.kind === 'auto' && p.auto.some((g) => g.on && g.bid.trim() !== '' && bidWhy(g.bid, currency))), (n) => `An automatic group has no right bid: ${n}`)
  const seen = new Map<string, number>()
  for (const p of plans) { const k = p.name.trim().toLowerCase(); if (k) seen.set(k, (seen.get(k) ?? 0) + 1) }
  say('twice', plans.filter((p) => (seen.get(p.name.trim().toLowerCase()) ?? 0) > 1), (n) => `Two campaigns have the same name: ${n}`)
  return out
}
/** Campaigns that show nothing until they get words or products. */
export const emptyPlans = (plans: readonly Plan[]): Plan[] => plans.filter((p) => (p.kind === 'keyword' && !p.words.length) || (p.kind === 'pat' && !p.products.length))

/** What all of them may cost in one day, in the smallest unit; a budget that cannot be read counts as nothing. */
export const dayCents = (plans: ReadonlyArray<Pick<Plan, 'budget'>>, currency: string): number => plans.reduce((a, p) => a + Math.round((amount(p.budget) ?? 0) * unitsOf(currency)), 0)

// ── the rules that come along ────────────────────────────────────────────────

/** One line of the table of a rule: where it looks, and what it makes of a search. The keys are the ones of the request. */
export interface RuleRow { st: boolean; tB: boolean; tP: boolean; tE: boolean; tBox: boolean; nP: boolean; nE: boolean; nBox: boolean }
export const ruleRow = (r: Partial<RuleRow> = {}): RuleRow => ({ st: false, tB: false, tP: false, tE: false, tBox: false, nP: false, nE: false, nBox: false, ...r })
export interface RuleWhen { metric: string; op: string; value: string }
export interface Rule { on: boolean; name: string; when: RuleWhen[]; rows: Record<string, RuleRow> }
export interface Rules { harvest: Rule; block: Rule }
const whenOf = (slug: string): RuleWhen[] => pcDefaultGroup(slug).conditions.map((c) => ({ metric: c.metric, op: c.op, value: c.value }))
export const noRules = (): Rules => ({ harvest: { on: true, name: '', when: whenOf('keyword-harvesting'), rows: {} }, block: { on: true, name: '', when: whenOf('negative-targeting'), rows: {} } })

/** The lines a rule starts with: it looks where searches are found, makes exact words of what sold, and blocks them there. */
export function startRows(plans: readonly Plan[]): { harvest: Record<string, RuleRow>; block: Record<string, RuleRow> } {
  const harvest: Record<string, RuleRow> = {}, block: Record<string, RuleRow> = {}, hasProducts = plans.some((p) => p.kind === 'pat')
  for (const p of plans) {
    if (p.kind === 'auto') { harvest[p.id] = ruleRow({ st: true, tE: true, tBox: hasProducts, nE: true }); block[p.id] = ruleRow({ st: true, nE: true }) }
    else if (p.kind === 'keyword' && !/exact/i.test(p.match)) { harvest[p.id] = ruleRow({ st: true, tE: true, nE: true }); block[p.id] = ruleRow({ st: true, nE: true }) }
  }
  return { harvest, block }
}
/** The lines the person sees and the ones for campaigns they did not touch. A campaign that is gone has no line. */
export function withStart(rules: Rules, plans: readonly Plan[]): Rules {
  const at = startRows(plans), of = (own: Record<string, RuleRow>, start: Record<string, RuleRow>) => Object.fromEntries(plans.flatMap((p) => { const r = own[p.id] ?? start[p.id]; return r ? [[p.id, r]] : [] }))
  return { harvest: { ...rules.harvest, rows: of(rules.harvest.rows, at.harvest) }, block: { ...rules.block, rows: of(rules.block.rows, at.block) } }
}
const setUp = (r: Rule): boolean => r.on && Object.values(r.rows).some((x) => Object.values(x).some(Boolean))

// ── who moves the bids ───────────────────────────────────────────────────────

/** `acos` '' = no target. `ask`: a rule for each campaign that proposes bids towards the target. */
export interface BidGoal { acos: string; ask: boolean; least: string; most: string }
export const startGoal = (): BidGoal => ({ acos: '30', ask: true, least: '', most: '' })
export function goalStops(g: BidGoal, currency: string, step: string): Stop[] {
  const out: Stop[] = [], acos = readNumber(g.acos), least = readNumber(g.least), most = readNumber(g.most)
  if (g.ask && g.acos.trim() === '') out.push({ id: 'acos', step, words: 'Give a target ACoS, or turn the bid rule off' })
  else if (g.acos.trim() !== '' && !(acos != null && acos > 0 && acos <= 100)) out.push({ id: 'acos', step, words: 'The target ACoS is a number from 1 to 100' })
  if (g.least.trim() !== '' && bidWhy(g.least, currency)) out.push({ id: 'least', step, words: 'The lowest bid is not right' })
  if (g.most.trim() !== '' && bidWhy(g.most, currency)) out.push({ id: 'most', step, words: 'The highest bid is not right' })
  if (least != null && most != null && least > most) out.push({ id: 'order', step, words: 'The lowest bid is over the highest one' })
  return out
}

export interface PlacesPct { top: string; rest: string; page: string }
export const noPlaces = (): PlacesPct => ({ top: '', rest: '', page: '' })
export const placeWhy = (v: string): string | null => { const n = readNumber(v); return v.trim() === '' || (n != null && n >= 0 && n <= 900 && Number.isInteger(n)) ? null : 'A whole number from 0 to 900' }

// ── the request ──────────────────────────────────────────────────────────────

export interface LaunchInput {
  maker: AdsMaker
  market: string
  group: string
  portfolioId: string
  products: readonly Product[]
  plans: readonly Plan[]
  places?: PlacesPct
  rules?: Rules | null
  goal?: BidGoal | null
  /** The Brain looks after them in place of the rules. */
  brain?: boolean
  startAt: AdsStartAt
}
const productRef = (p: Product) => ({ asin: p.asin || undefined, sku: p.sku || undefined, productId: p.id })
const ruleBody = (r: Rule, name: string, slug: string) => ({ ruleName: r.name.trim() || name, automate: true, perf: { ...pcDefaultGroup(slug), conditions: r.when.filter((w) => w.value.trim() !== '') }, rows: r.rows })

/** The body of `campaign-builder/sp-super-wizard/launch`. The bidding type is not in it: a new campaign bids down only, the server says so. */
export function launchBody(i: LaunchInput) {
  const group = i.group.trim(), pct = (v: string | undefined) => { const n = readNumber(v ?? ''); return n ? String(n) : undefined }
  const rules = i.brain || !i.rules ? null : i.rules
  return {
    maker: i.maker, startAt: i.startAt, market: i.market, productGroupName: group,
    products: i.products.map(productRef),
    ...(i.portfolioId ? { portfolioId: i.portfolioId } : {}),
    campaigns: i.plans.map((p) => ({
      id: p.id, name: p.name.trim(), adGroupName: p.groupName.trim() || `${p.name.trim()} Ad Group`, kind: p.kind, matchType: p.match, ...(p.theme !== '-' ? { theme: p.theme } : {}),
      bidEur: amount(p.bid), budgetEur: amount(p.budget),
      keywords: p.kind === 'keyword' ? p.words.map((w) => ({ text: w.text, ...(p.match.includes('&') ? {} : { matchType: w.match }), bidEur: amount(w.bid) ?? undefined })) : [],
      productTargets: p.kind === 'pat' ? p.products.map(productRef) : [],
      autoGroups: p.kind === 'auto' ? p.auto.map((g) => ({ key: g.key, enabled: g.on, bidEur: autoBid(g, p.bid) })) : undefined,
      negKeywords: p.blocks.map((b) => ({ text: b.text, matchType: b.match })),
      negProducts: p.blockProducts.map(productRef),
    })),
    placementBids: { tos: pct(i.places?.top), pdp: pct(i.places?.page), ros: pct(i.places?.rest) },
    rules: { harvest: rules && setUp(rules.harvest) ? ruleBody(rules.harvest, `${group} — Auto Harvest`, 'keyword-harvesting') : undefined, negative: rules && setUp(rules.block) ? ruleBody(rules.block, `${group} — Negative Targeting`, 'negative-targeting') : undefined },
    automationMode: i.brain ? 'ai' as const : 'rule' as const,
    bidConfig: !i.brain && i.goal?.ask && i.goal.acos.trim() ? { strategy: 'targetAcos', targetAcos: String(readNumber(i.goal.acos) ?? ''), minBid: i.goal.least.trim(), maxBid: i.goal.most.trim() } : undefined,
  }
}

// ── keep the campaigns of one build apart ────────────────────────────────────

/** The words a campaign has are blocked where they would cost twice: a wider campaign of the same words, and the automatic one. */
export function keptApart(plans: readonly Plan[], on: boolean): Plan[] {
  const kept = applyAutoNegatives(plans.map((p) => ({ id: p.id, kind: p.kind, matchType: p.match, keywordType: p.theme, keywords: p.words.map((w) => w.text), negKeywords: p.blocks.map((b): NegKeyword => ({ text: b.text, matchType: b.match, ...(b.auto ? { auto: true } : {}) })) })), on)
  return plans.map((p, i) => ({ ...p, blocks: kept[i]!.negKeywords.map((n): Block => ({ text: n.text, match: n.matchType, ...(n.auto ? { auto: true as const } : {}) })) }))
}

// ── words ────────────────────────────────────────────────────────────────────

/** Lines or commas to words: trimmed, one space, without the ones that are there. */
export const typedWords = (text: string): string[] => [...new Map(text.split(/[\n,;]/).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean).map((t) => [t.toLowerCase(), t])).values()]
const wordKey = (w: { text: string; match: string }) => `${w.text.toLowerCase()}|${w.match}`
export function addWords<W extends { text: string; match: string }>(have: readonly W[], more: readonly W[]): W[] {
  const seen = new Set(have.map(wordKey))
  return [...have, ...more.filter((w) => { const k = wordKey(w); if (seen.has(k)) return false; seen.add(k); return true })]
}
export const hasWord = (have: ReadonlyArray<{ text: string; match: string }>, w: { text: string; match: string }): boolean => { const k = wordKey(w); return have.some((x) => wordKey(x) === k) }
