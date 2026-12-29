/**
 * An AI goal: which products, what the person wants, what it may cost, words to begin with. What the form holds, what is sent
 * (`ai-goals`, then `ai-goals/:id/materialize`), and what a goal that runs can still change. Pure.
 */
import { ADS_GOAL_PART, adsGoalPct } from '@nexus/shared/ads-goal-part'
import type { AdsStartAt } from '@nexus/shared/ads-makers'
import { ownStop } from '../../_shared/ownNumber'
import { money, readNumber, unitsOf } from '../../campaigns/_manager/format'
import type { PlaceFormPart } from '../../create/_makers/common'
import { amount, bidWhy, dayWhy, type Product, type Stop } from '../../create/_makers/plans'

export type Aim = 'earn' | 'balance' | 'grow' | 'seen' | 'sellout' | 'top'
/**
 * `part`: of what a sale earns, for the ads. `up`: the plan works at so many times the target while the aim
 * runs (autopilot presets). `plain`: the target when Nexus does not know what a sale earns.
 */
export const AIMS: Readonly<Record<Aim, { api: string; name: string; says: string; part: number; up: number; plain: number; find: [number, number] }>> = {
  earn: { api: 'ROAS', name: 'Earn', says: 'Fewer orders, but you keep more of each one.', part: ADS_GOAL_PART.aiGoal.earn, up: 1, plain: 20, find: [3, 30] },
  balance: { api: 'SALES', name: 'Balance', says: 'More orders, and still money left on each one.', part: ADS_GOAL_PART.aiGoal.balance, up: 1, plain: 30, find: [2, 20] },
  grow: { api: 'SALES', name: 'Grow', says: 'As many orders as you can get without losing money.', part: ADS_GOAL_PART.aiGoal.grow, up: 1, plain: 40, find: [2, 20] },
  seen: { api: 'IMPRESSION', name: 'Be seen', says: 'Many people see a new product. It costs more than it earns at first.', part: 0.8, up: 1.6, plain: 30, find: [1, 10] },
  sellout: { api: 'LIQUIDATE', name: 'Sell out', says: 'Old stock goes. The ads may cost more than an order leaves.', part: 0.8, up: 2.5, plain: 30, find: [1, 10] },
  top: { api: 'RANK', name: 'Own the top', says: 'Hold the first place in the search. Today it works like Balance.', part: ADS_GOAL_PART.aiGoal.balance, up: 1, plain: 30, find: [2, 20] },
}
export const MAIN: readonly Aim[] = ['earn', 'balance', 'grow'], SPECIAL: readonly Aim[] = ['seen', 'sellout', 'top']
/** The target of an aim, from 5 to 300: a part of what a sale earns, or a plain number. */
export const targetFor = (a: Aim, earns: number | null): number => (earns == null ? AIMS[a].plain : Math.min(300, Math.max(5, adsGoalPct(earns * 100, AIMS[a].part))))

export interface GoalForm extends PlaceFormPart {
  aim: Aim
  /** '' = it follows the aim and what a sale earns. */
  acos: string
  /** The tick for a number of their own, where the tax is not known (`ownNumber.ts`). */
  sure: string
  least: string; most: string
  /** By product. */
  budgets: Record<string, string>
  shared: boolean; total: string
  words: string[]; not: string[]; targets: string[]; away: string[]
  ask: boolean; startAt: AdsStartAt
  /** The goal that is kept already for exactly these settings: a second press builds its campaigns, not a second goal. */
  kept: { id: string; of: string } | null
}
export const goalStart = (): GoalForm => ({ market: '', group: '', portfolio: '', products: [], aim: 'balance', acos: '', sure: '', least: '', most: '', budgets: {}, shared: false, total: '', words: [], not: [], targets: [], away: [], ask: true, startAt: 'low', kept: null })
export const MOST = 10
export const acosOf = (f: Pick<GoalForm, 'acos' | 'aim'>, earns: number | null): number | null => (f.acos.trim() ? readNumber(f.acos) : targetFor(f.aim, earns))
export const dayOf = (f: GoalForm, currency: string): number => { const c = (v: string | undefined) => Math.round((amount(v ?? '') ?? 0) * unitsOf(currency)); return f.shared ? c(f.total) : f.products.reduce((a, p) => a + c(f.budgets[p.id]), 0) }

export function goalBody(f: GoalForm, earns: number | null, currency: string) {
  const cents = (v: string) => { const n = amount(v); return n == null ? null : Math.round(n * unitsOf(currency)) }, asins = (l: readonly string[]) => l.map((x) => x.trim().toUpperCase())
  return {
    name: f.group.trim(), aiTarget: AIMS[f.aim].api, budgetMode: f.shared ? 'SHARED' : 'STRICT', advancedAllocation: false, totalBudgetCents: f.shared ? cents(f.total) ?? 0 : null,
    products: f.products.map((p) => ({ productId: p.id, asin: p.asin, sku: p.sku, name: p.name, imageUrl: p.imageUrl, budgetCents: cents(f.budgets[p.id] ?? '') ?? 0 })),
    seedKeywords: f.words, excludeKeywords: f.not, productTargets: asins(f.targets), excludeAsins: asins(f.away), portfolioId: f.portfolio || null, marketplace: f.market || null, targetAcosPct: Math.round(acosOf(f, earns) ?? 0) || null, bidMinCents: cents(f.least), bidMaxCents: cents(f.most),
  }
}
const ASIN = /^B0[A-Z0-9]{8}$/i
/** What can be said about the numbers that a goal can still change after its start. */
export function limitStops(f: Pick<GoalForm, 'group' | 'aim' | 'acos' | 'least' | 'most'>, currency: string): Stop[] {
  const out: Stop[] = [], a = f.acos.trim() ? readNumber(f.acos) : 30, least = readNumber(f.least), most = readNumber(f.most)
  if (!f.group.trim()) out.push({ id: 'group', step: 'what', words: 'Give the goal a name first' })
  if (a == null || a < 5 || a > 300) out.push({ id: 'acos', step: 'goal', words: 'The target ACoS is a number from 5 to 300' })
  if (f.least.trim() && bidWhy(f.least, currency, 0.05)) out.push({ id: 'least', step: 'goal', words: `The lowest bid: ${bidWhy(f.least, currency, 0.05)!.toLowerCase()}` })
  if (f.most.trim() && bidWhy(f.most, currency, 0.1)) out.push({ id: 'most', step: 'goal', words: `The highest bid: ${bidWhy(f.most, currency, 0.1)!.toLowerCase()}` })
  else if (most != null && most <= (f.least.trim() ? least ?? 0 : 0.05)) out.push({ id: 'most', step: 'goal', words: 'The highest bid has to be over the lowest one' })
  return out
}
/** Where the tax is not known no goal is offered: a number of the person's own, and the tick. `was`: the number that the goal holds already. */
export const ownStops = (f: Pick<GoalForm, 'market' | 'acos' | 'sure'>, noTax: boolean, was?: string): Stop[] => { const s = noTax ? ownStop(f, [5, 300], was) : null; return s ? [{ ...s, step: 'goal' }] : [] }
/** What a new goal sends while no goal is offered: an aim that was picked before is closed too, so it is not sent. Its factor would work on the own number. */
export const sentForm = (f: GoalForm, shut: boolean): GoalForm => (shut && f.aim !== 'balance' ? { ...f, aim: 'balance' } : f)
export function goalStops(f: GoalForm, currency: string, noTax = false): Stop[] {
  const out: Stop[] = []
  if (!f.products.length) out.push({ id: 'products', step: 'what', words: 'Add a product first' })
  if (!f.market) out.push({ id: 'market', step: 'what', words: 'Pick a market' })
  out.push(...ownStops(f, noTax), ...limitStops(f, currency))
  if (f.products.length && f.shared && dayWhy(f.total, currency)) out.push({ id: 'total', step: 'money', words: `The budget for all: ${dayWhy(f.total, currency)!.toLowerCase()}` })
  const low = f.shared ? [] : f.products.filter((p) => dayWhy(f.budgets[p.id] ?? '', currency))
  if (low.length) out.push({ id: 'budgets', step: 'what', words: low.length === 1 ? `The budget of ${low[0]!.name || low[0]!.sku}: ${dayWhy(f.budgets[low[0]!.id] ?? '', currency)!.toLowerCase()}` : `${low.length} products have no right budget: ${dayWhy('', currency)!.toLowerCase()}` })
  const odd = [...f.targets, ...f.away].filter((a) => !ASIN.test(a.trim()))
  if (odd.length) out.push({ id: 'asins', step: 'words', words: `This is no product number of Amazon: ${odd.slice(0, 3).join(', ')}` })
  return out
}

// ── what comes from the server ───────────────────────────────────────────────

export interface Planned { setLabel: string; role: 'AUTO' | 'RESEARCH' | 'PERF' | 'PAT'; name: string; /** The amounts are not in the answer for somebody who may not see money. */ budgetCents?: number; seeds: Array<{ text: string; bidCents?: number }>; autoGroups: Array<{ key: string; bidEur?: number }>; productTargets: string[]; negativeKeywords: Array<{ text: string }>; negativeAsins: string[]; products?: unknown[]; /** The first bid of its ad group, and of a product it aims at. */ startBidCents?: number; /** Its own first bids that a limit moved. */ held?: StartHeld[] }
/** First bids that a limit of the person moved. */
export interface StartHeld { side: 'max' | 'min'; fromCents?: number; toCents?: number; place: 'market' | 'portfolio' | 'line' | 'category' | 'product' | 'goal'; label: string }
/** A lowest bid over a highest one: they do not fit, and the highest counts. */
export interface Crossed { of?: string | null; max: Pick<StartHeld, 'toCents' | 'place' | 'label'>; min: Pick<StartHeld, 'toCents' | 'place' | 'label'> }
export interface Scaffold { campaigns: Planned[]; rules: Array<{ kind: string; name: string }>; guardrails: { targetAcosPct?: number; bidMinCents?: number; bidMaxCents?: number }; totalDailyBudgetCents?: number; /** `of`: the campaigns of which product; null: of all. */ startHeld?: Array<StartHeld & { of?: string | null }>; crossed?: Crossed[]; warnings: string[] }
export const ROLE: Readonly<Record<Planned['role'], { name: string; says: string }>> = { AUTO: { name: 'Finder', says: 'Amazon picks the searches' }, RESEARCH: { name: 'Research', says: 'Wide words, to find new ones' }, PERF: { name: 'Winners', says: 'Exact words, and all that sell later' }, PAT: { name: 'Products', says: 'Pages of others' } }
/** The campaigns by their role: how many sets, and what they cost together. */
export function byRole(s: Scaffold | null): Array<{ role: Planned['role']; sets: number; cents: number | null; n: number }> {
  const out = new Map<Planned['role'], { role: Planned['role']; sets: number; cents: number | null; n: number }>()
  for (const c of s?.campaigns ?? []) { const x = out.get(c.role) ?? { role: c.role, sets: 0, cents: 0, n: c.role === 'PAT' ? c.productTargets.length : c.seeds.length }; x.sets++; x.cents = x.cents === null || c.budgetCents === undefined ? null : x.cents + c.budgetCents; out.set(c.role, x) }
  return [...out.values()]
}
/** ", €0.45 to €0.83": the first bids of a campaign; nothing when it has none, or when they may not be seen. */
export function bidsSay(c: Pick<Planned, 'seeds' | 'autoGroups' | 'productTargets' | 'startBidCents'>, currency: string): string {
  const bids = [...c.seeds.map((s) => s.bidCents), ...c.autoGroups.map((a) => (a.bidEur === undefined ? undefined : Math.round(a.bidEur * unitsOf(currency)))), ...c.productTargets.map(() => c.startBidCents)].filter((b): b is number => typeof b === 'number')
  const low = Math.min(...bids), high = Math.max(...bids)
  return bids.length ? `, ${money(low, currency)}${high > low ? ` to ${money(high, currency)}` : ''}` : ''
}
/** What is known of the goal over its campaigns. A limit of the person holds the later bids too, also when the goal itself allows more. */
export function planTags(s: Scaffold, currency: string): string[] {
  const g = s.guardrails, own = [...(s.startHeld ?? []), ...(s.crossed ?? []).flatMap((x) => [x.max, x.min])].some((x) => x.place !== 'goal')
  return [
    ...(g.targetAcosPct === undefined ? [] : [`Target ACoS ${g.targetAcosPct}%`]), ...(s.totalDailyBudgetCents === undefined ? [] : [`At most ${money(s.totalDailyBudgetCents, currency)} a day`]),
    ...(g.bidMinCents === undefined || g.bidMaxCents === undefined ? [] : [`Later bids ${money(g.bidMinCents, currency)} to ${money(g.bidMaxCents, currency)}${own ? ', inside of your limits' : ''}`]),
  ]
}
const HELD: Readonly<Record<StartHeld['place'], (side: string, label: string, market: string) => string>> = {
  market: (side, _, market) => `your ${side} for ${market}`, goal: (side) => `the ${side} of this goal`, portfolio: (side, label) => `your ${side} for the portfolio “${label}”`,
  line: (side, label) => `your ${side} for the product “${label}”`, product: (side, label) => `your ${side} for the product “${label}”`, category: (side, label) => `your ${side} for the category “${label}”`,
}
const some = (names: readonly string[]): string => (names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '')
/**
 * The first bids of a goal stand inside of the person's own limits: which limit moved the bids of which product, and from where. The
 * same limit is said once. Who may not see the amounts reads it without them. `nameOf`: the name of the product of these campaigns.
 */
export function startSays(s: Pick<Scaffold, 'campaigns' | 'startHeld' | 'crossed'> | null, market: string, currency: string, nameOf: (label: string) => string = (x) => x): string[] {
  const sets = new Set(s?.campaigns.map((c) => c.setLabel)).size, shared = sets === 1 && (s?.campaigns[0]?.products?.length ?? 1) > 1, by = new Map<string, { h: StartHeld; of: string[] }>()
  for (const { of, ...h } of s?.startHeld ?? []) {
    const key = [h.side, h.place, h.label, h.toCents].join('|'), x = by.get(key) ?? { h, of: [] }, further = h.side === 'max' ? Math.max : Math.min
    by.set(key, { h: { ...x.h, fromCents: h.fromCents === undefined || x.h.fromCents === undefined ? undefined : further(h.fromCents, x.h.fromCents) }, of: of ? [...x.of, nameOf(of)] : x.of })
  }
  const said = [...by.values()].map(({ h, of }) => {
    const top = h.side === 'max', why = HELD[h.place](top ? 'highest bid' : 'lowest bid', h.label, market), who = !of.length || of.length === sets ? 'The first bids' : `${some(of)}: the first bids`, no = h.toCents === undefined || h.fromCents === undefined
    const says = no ? `${who} ${top ? 'are held at' : 'are lifted to'} ${why}.` : top ? `${who} are ${money(h.toCents!, currency)} at most, not ${money(h.fromCents!, currency)}: that is ${why}.` : `${who} are lifted to ${why}: ${money(h.toCents!, currency)}, not ${money(h.fromCents!, currency)}.`
    return shared && ['line', 'category', 'product'].includes(h.place) ? `${says} All products share these campaigns, so it holds all of them.` : says
  }), limit = (x: Crossed['max'], side: string) => `${HELD[x.place](side, x.label, market)}${x.toCents === undefined ? '' : `, ${money(x.toCents, currency)}`}`, clash = new Map<string, string[]>()
  for (const x of s?.crossed ?? []) {
    const words = `${limit(x.min, 'lowest bid')}${x.min.toCents === undefined ? '' : ','} does not fit with ${limit(x.max, 'highest bid')}: the highest one counts.`
    clash.set(words, [...(clash.get(words) ?? []), ...(x.of ? [nameOf(x.of)] : [])])
  }
  return [...said, ...[...clash].map(([words, of]) => (of.length && of.length < sets ? `${some(of)}: ${words}` : words.replace(/^./, (c) => c.toUpperCase())))]
}
/** Beside the first bids of one campaign: what a limit did to them, and when two limits do not fit. */
export function movedSays(c: Pick<Planned, 'held' | 'setLabel'>, crossed: readonly Crossed[] = [], currency = 'EUR'): string | null {
  const x = crossed.find((y) => !y.of || y.of === c.setLabel), cash = (n: number | undefined) => (n === undefined ? '' : ` ${money(n, currency)}`), held = c.held ?? []
  if (x) return held.some((h) => h.side === 'max') ? `Held at your highest bid${cash(x.max.toCents)}. Your lowest bid${cash(x.min.toCents)} does not fit with it.` : `Your lowest bid${cash(x.min.toCents)} does not fit with your highest bid${cash(x.max.toCents)}.`
  const s = held.map((h) => (h.side === 'min' ? 'lifted to your lowest bid' : 'held at your highest bid'))
  return s.length ? s.join(', ').replace(/^./, (y) => y.toUpperCase()) : null
}
export interface IdeaBudget { asin: string; hasHistory: boolean; daysWithSpend: number; windowDays: number; lowCents: number; highCents: number }
/** The ideas that say an amount: who may not see money gets them without one, and then the page proposes none. */
export const saidBudgets = (ideas: ReadonlyArray<Omit<IdeaBudget, 'lowCents' | 'highCents'> & { lowCents?: number; highCents?: number }>): IdeaBudget[] => ideas.filter((b): b is IdeaBudget => b.lowCents !== undefined && b.highCents !== undefined)
/** Budgets that nobody wrote yet begin with the low end of the idea. */
export const fillBudgets = (f: GoalForm, ideas: readonly IdeaBudget[], currency: string): Record<string, string> | null => {
  const by = new Map(ideas.map((b) => [b.asin, b])), more = f.products.flatMap((p) => { const b = by.get(p.asin); return b && f.budgets[p.id] === undefined ? [[p.id, (b.lowCents / unitsOf(currency)).toFixed(2)]] : [] })
  return more.length ? { ...f.budgets, ...Object.fromEntries(more) } : null
}

// ── a goal that is there ─────────────────────────────────────────────────────

export interface WireGoal { id: string; name: string; aiTarget: string; budgetMode: string; totalBudgetCents: number | null; products: Array<{ productId?: string; asin?: string; sku?: string; name?: string; imageUrl?: string | null; budgetCents?: number | null }>; seedKeywords: string[]; excludeKeywords: string[]; productTargets: string[]; excludeAsins: string[]; marketplace: string | null; portfolioId: string | null; /** Missing: hidden from this person. */ targetAcosPct?: number | null; bidMinCents?: number | null; bidMaxCents?: number | null; status: string }
export interface WireDetail { goal: WireGoal; campaigns: Array<{ id: string; role: string; name: string; dailyBudgetCents: number }>; plan: { id: string; autonomy: string; enabled: boolean } | null }
export function fromGoal(d: WireDetail, currency: string): GoalForm {
  const g = d.goal, text = (c: number | null | undefined) => (c == null ? '' : (c / unitsOf(currency)).toFixed(2)), products = (g.products ?? []).map((p, i): Product => ({ id: p.productId ?? p.asin ?? `p${i}`, name: p.name ?? '', sku: p.sku ?? '', asin: p.asin ?? '', imageUrl: p.imageUrl ?? null, parentId: null, stock: null }))
  return { ...goalStart(), market: g.marketplace ?? '', group: g.name, portfolio: g.portfolioId ?? '', products, aim: (Object.keys(AIMS) as Aim[]).find((a) => AIMS[a].api === g.aiTarget) ?? 'balance', acos: g.targetAcosPct == null ? '30' : String(g.targetAcosPct), least: text(g.bidMinCents), most: text(g.bidMaxCents), budgets: Object.fromEntries(products.map((p, i) => [p.id, text(g.products[i]!.budgetCents)])), shared: g.budgetMode === 'SHARED', total: text(g.totalBudgetCents), words: g.seedKeywords ?? [], not: g.excludeKeywords ?? [], targets: g.productTargets ?? [], away: g.excludeAsins ?? [], ask: !!d.plan && d.plan.enabled && d.plan.autonomy !== 'OFF' }
}
/** A new goal after one that is there: the same settings, another name, and it begins as a new one does (asks, at a very low bid). */
export const copyOf = (d: WireDetail, currency: string): GoalForm => ({ ...fromGoal(d, currency), group: `${d.goal.name.replace(/, copy( \d+)?$/, '')}, copy`, ask: true, startAt: 'low', kept: null })
/** Only what is different goes to the server. `ask` undefined: the goal runs by itself, and stays so. */
export function changesOf(was: GoalForm, now: GoalForm, currency: string): Record<string, unknown> {
  const c = (v: string) => { const n = amount(v); return n == null ? null : Math.round(n * unitsOf(currency)) }
  return {
    ...(was.group.trim() !== now.group.trim() ? { name: now.group.trim() } : {}), ...(AIMS[was.aim].api !== AIMS[now.aim].api ? { aiTarget: AIMS[now.aim].api } : {}), ...(readNumber(was.acos) !== readNumber(now.acos) ? { targetAcosPct: Math.round(readNumber(now.acos) ?? 30) } : {}),
    ...(c(was.least) !== c(now.least) ? { bidMinCents: c(now.least) } : {}), ...(c(was.most) !== c(now.most) ? { bidMaxCents: c(now.most) } : {}), ...(was.ask !== now.ask ? { mode: now.ask ? 'SUGGEST' : 'OFF' } : {}),
  }
}
