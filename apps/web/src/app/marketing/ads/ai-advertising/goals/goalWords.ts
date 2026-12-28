/** AI Advertising › Goals: what a goal is called, what it aims at, what works alone, why "Auto" is closed. Pure. */
import type { AdsGoalLine, AdsGoalMode, AdsGoalPlan, AdsGoalsAnswer, AdsGoalState } from '@nexus/shared/ads-goals'
import { listOf, plural } from '../../_today/values'
import { count } from '../../campaigns/_manager/format'

/** The five things a goal can want, as they are stored. "Balance" and "Grow" of the maker are one of them: only their target is different. */
export const WANT: Readonly<Record<string, { name: string; says: string }>> = {
  ROAS: { name: 'Earn', says: 'fewer orders, but you keep more of each one' }, SALES: { name: 'More orders', says: 'as many orders as your target allows' }, IMPRESSION: { name: 'Be seen', says: 'many people see a new product; it costs more than it earns at first' },
  LIQUIDATE: { name: 'Sell out', says: 'old stock goes; the ads may cost more than an order leaves' }, RANK: { name: 'Own the top', says: 'the first place in the search; today it works like More orders' },
}
export const wantName = (aim: string): string => WANT[aim]?.name ?? 'More orders'
export const MODE: Readonly<Record<AdsGoalMode, string>> = { OFF: 'Off', ASK: 'Ask me', AUTO: 'Auto' }
export const STATE: Readonly<Record<AdsGoalState, string>> = { runs: 'Built', part: 'A campaign is missing', draft: 'Not started', archived: 'Archived' }
export const ROLE: Readonly<Record<string, { name: string; says: string }>> = { AUTO: { name: 'Finder', says: 'Amazon picks the searches' }, RESEARCH: { name: 'Research', says: 'Wide words, to find new ones' }, PERF: { name: 'Winners', says: 'Exact words that sell' }, PAT: { name: 'Products', says: 'On the pages of other products' } }
/** When its two rules find something, by what the goal wants (coordination.ts thresholds): orders of a search, and its cost in cents without a sale; both in 60 days. */
export const RULES_AT: Readonly<Record<string, { orders: number; cents: number }>> = { ROAS: { orders: 3, cents: 3000 }, SALES: { orders: 2, cents: 2000 }, IMPRESSION: { orders: 1, cents: 1000 }, LIQUIDATE: { orders: 1, cents: 1000 }, RANK: { orders: 2, cents: 2000 } }
/** Nexus' own target when nobody wrote one (autopilot presets). */
export const PLAIN_TARGET = 30
export const targetOf = (g: Pick<AdsGoalLine, 'targetPct'>): number => g.targetPct ?? PLAIN_TARGET
/** What it really works at: "Be seen" and "Sell out" go over the target on purpose. Null: at the target itself. */
export const worksAt = (g: Pick<AdsGoalLine, 'targetPct' | 'factor'>): number | null => (g.factor === 1 ? null : Math.round(targetOf(g) * g.factor))

/** The test before "Auto", one line for each of its three parts. */
export function testOf(g: Pick<AdsGoalLine, 'test'>): Array<{ id: string; ok: boolean; name: string }> {
  const t = g.test
  return t ? [
    { id: 'days', ok: t.days >= t.ofDays, name: `Asked for ${t.ofDays} days (now ${count(t.days)})` }, { id: 'looks', ok: t.looks >= t.ofLooks, name: `${t.ofLooks} of its questions answered (now ${count(t.looks)})` },
    { id: 'done', ok: t.done >= t.ofDone, name: `${plural(t.ofDone, 'change')} done with your yes (now ${count(t.done)})` },
  ] : []
}
/** Why "Auto" cannot be picked. Also a goal that passed its test stays on "Ask me": the way to "Auto" is not open. */
export function autoWhy(g: Pick<AdsGoalLine, 'test'>): string {
  const open = testOf(g).filter((x) => !x.ok).map((x) => x.name.charAt(0).toLowerCase() + x.name.slice(1))
  return open.length ? `Not open yet. Its test still needs: ${listOf(open)}` : 'Planned. Its test is passed, but a goal cannot be set on Auto here yet'
}
export const WATCH_WHY = 'Planned: a goal cannot only watch yet. “Ask me” changes nothing without your yes'
/** A step picked in the list, before it is saved. */
export const heldStep = (g: AdsGoalLine, step: string): string | null => (step === 'AUTO' && g.mode !== 'AUTO' ? autoWhy(g) : step === 'WATCH' ? WATCH_WHY : null)

// ── what works alone ─────────────────────────────────────────────────────────

/** One thing that works without a question, or goes on although its goal is off. `goal`: the goal it belongs to; none for a plan without one. */
export interface Working { id: string; kind: 'goal' | 'plan' | 'rule'; ref: string; /** The plan and the rules whose changes are its own. */ by: string[]; name: string; does: string; goal: AdsGoalLine | null; state: 'alone' | 'still_on'; lastLookAt: string | null; changes7d: number | null }
const RULE_DOES = { harvest: 'makes a search that sells to a keyword of its own', negate: 'blocks searches that cost money and sell nothing' } as const
export function workingOf(a: Pick<AdsGoalsAnswer, 'goals' | 'plans' | 'lost'>): Working[] {
  const goals = a.goals.flatMap((g): Working[] => {
    const own = [g.planId, ...g.rules.map((r) => r.id)].filter((x): x is string => !!x), lines: Working[] = []
    if (g.mode === 'AUTO') lines.push({ id: `goal:${g.id}`, kind: 'goal', ref: g.id, by: own, name: g.name, does: `sets the bids and budgets of ${plural(g.campaigns.length, 'campaign')}, finds and blocks searches`, goal: g, state: 'alone', lastLookAt: g.lastLookAt, changes7d: g.changes7d })
    else for (const r of g.rules) if (r.on && (r.alone || g.mode === 'OFF')) lines.push({ id: `rule:${r.id}`, kind: 'rule', ref: r.id, by: [r.id], name: r.name, does: `${RULE_DOES[r.does]}${g.mode === 'OFF' ? '. Its goal is off, and it goes on' : ''}`, goal: g, state: r.alone ? 'alone' : 'still_on', lastLookAt: null, changes7d: null })
    return lines
  })
  return [...goals, ...a.plans.filter((p) => p.mode === 'AUTO').map((p): Working => ({ id: `plan:${p.planId}`, kind: 'plan', ref: p.planId, by: [p.planId], name: p.name, does: `sets the bids and budgets of ${plural(p.campaigns, 'campaign')}. It was made without a goal`, goal: null, state: 'alone', lastLookAt: p.lastLookAt, changes7d: p.changes7d })),
    ...(a.lost ?? []).map((r): Working => ({ id: `rule:${r.id}`, kind: 'rule', ref: r.id, by: [r.id], name: r.name, does: `${RULE_DOES[r.does]}. It belongs to a goal that is gone`, goal: null, state: r.alone ? 'alone' : 'still_on', lastLookAt: null, changes7d: null }))]
}
export const accountSays = (account: AdsGoalsAnswer['account']): string | null => (account === 'asks' ? 'The main switch of your ads stands on Ask me. So also what stands on Auto here sends nothing before your yes.' : account === 'stopped' ? 'All ads automation is stopped. Nothing here sends a change until you press Start.' : null)

// ── a change of a goal ───────────────────────────────────────────────────────

/** One goal, plan or rule that gets another step. `was`: what "Take it back" puts there again; "Auto" is not put back. */
export interface GoalDoing { id: string; kind: Working['kind']; ref: string; name: string; was: AdsGoalMode }
export const doingOf = (w: Working): GoalDoing => ({ id: w.id, kind: w.kind, ref: w.ref, name: w.name, was: w.state === 'alone' ? 'AUTO' : 'ASK' })
export const goalDoing = (g: Pick<AdsGoalLine, 'id' | 'name' | 'mode'>): GoalDoing => ({ id: `goal:${g.id}`, kind: 'goal', ref: g.id, name: g.name, was: g.mode })
export const planDoing = (p: Pick<AdsGoalPlan, 'planId' | 'name' | 'mode'>): GoalDoing => ({ id: `plan:${p.planId}`, kind: 'plan', ref: p.planId, name: p.name, was: p.mode })
/** The request that sets one of them on "Off" or "Ask me". */
export function modeRequest(d: Pick<GoalDoing, 'kind' | 'ref'>, to: 'OFF' | 'ASK'): { path: string; body: object } {
  const id = encodeURIComponent(d.ref), A = '/api/advertising'
  if (d.kind === 'goal') return { path: `${A}/ai-goals/${id}`, body: { mode: to === 'OFF' ? 'OFF' : 'SUGGEST' } }
  if (d.kind === 'plan') return { path: `${A}/autopilot-plans/${id}`, body: to === 'OFF' ? { enabled: false } : { enabled: true, autonomy: 'SUGGEST' } }
  return { path: `${A}/autonomy/rules/${id}`, body: { level: to === 'OFF' ? 'OFF' : 'PROPOSE' } }
}
/** What a new step means for a goal, before it is saved. */
export const stepSays = (from: AdsGoalMode, to: AdsGoalMode): string => (to === 'OFF' ? 'It and its two rules stop at once, and its open questions go away. Its campaigns stay on at Amazon with the bids they have.' : from === 'AUTO' ? 'From now on it and its two rules ask you before each change.' : 'It looks every 15 minutes and asks you before each change. Its two rules ask you too.')

// ── the list ─────────────────────────────────────────────────────────────────

export const searchIn = (g: AdsGoalLine): string => `${g.name} ${g.product.name} ${wantName(g.aim)} ${g.market ?? ''}`
export interface Choice { state: string[]; mode: string[]; want: string[]; kind: string[]; spend: Range; acos: Range }
export interface Range { min: string; max: string }
export const NO_RANGE: Range = { min: '', max: '' }
const inRange = (v: number | null | undefined, r: Range): boolean => { const n = (t: string) => (t.trim() === '' ? null : Number(t.replace(',', '.'))), lo = n(r.min), hi = n(r.max); return (lo === null && hi === null) || (v != null && (lo === null || v >= lo) && (hi === null || v <= hi)) }
export const chosen = (g: AdsGoalLine, c: Choice): boolean => (!c.state.length || c.state.includes(g.state)) && (!c.mode.length || c.mode.includes(g.mode)) && (!c.want.length || c.want.includes(g.aim)) && (!c.kind.length || c.kind.includes(g.budget.shared ? 'shared' : 'own'))
  && inRange(g.numbers.spendCents == null ? null : g.numbers.spendCents / 100, c.spend) && inRange(g.numbers.acosPct, c.acos)
/** "2 on Ask me, 1 off", the strongest first. */
export const modesWords = (goals: readonly AdsGoalLine[]): string => (['AUTO', 'ASK', 'OFF'] as const).map((m) => [m, goals.filter((g) => g.state !== 'draft' && g.mode === m).length] as const).filter(([, n]) => n > 0).map(([m, n]) => (m === 'OFF' ? `${n} off` : `${n} on ${MODE[m]}`)).join(', ')

// ── the days ─────────────────────────────────────────────────────────────────

export interface DayPoint { day: string; spend: number; sales: number; orders: number; clicks: number; acos: number | null }
/** The numbers of the picture this browser kept, as before. Nothing kept: all four stand there. One or two of them: two. */
export const PICTURE_KEY = 'aiad-chart-metrics'
export const FOUR = ['spend', 'sales', 'acos', 'orders'] as const
export function fourKept(raw: string | null): boolean {
  try { const v: unknown = JSON.parse(raw ?? 'null'), n = Array.isArray(v) ? FOUR.filter((k) => v.includes(k)).length : 0; return n === 0 || n > 2 } catch { return true }
}
/** The days of some goals in one currency, up to the newest day that was read: a day without a line cost nothing. ACoS without a sale is a gap. `units`: cents of one unit. */
export function daysOf(a: Pick<AdsGoalsAnswer, 'days' | 'window' | 'through'>, currency: string, ids: ReadonlySet<string> | null, units: number): DayPoint[] {
  const by = new Map<string, { spend: number; sales: number; orders: number; clicks: number }>()
  for (const d of a.days) if (d.currency === currency && (!ids || ids.has(d.goalId))) { const x = by.get(d.day) ?? { spend: 0, sales: 0, orders: 0, clicks: 0 }; x.spend += d.spendCents ?? 0; x.sales += d.salesCents ?? 0; x.orders += d.orders; x.clicks += d.clicks; by.set(d.day, x) }
  const out: DayPoint[] = []
  for (let t = Date.parse(`${a.window.from}T00:00:00Z`), end = Date.parse(`${a.through && a.through < a.window.to ? a.through : a.window.to}T00:00:00Z`); t <= end; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10), x = by.get(day)
    out.push({ day, spend: (x?.spend ?? 0) / units, sales: (x?.sales ?? 0) / units, orders: x?.orders ?? 0, clicks: x?.clicks ?? 0, acos: x && x.sales > 0 ? (x.spend / x.sales) * 100 : null })
  }
  return out
}

/** Where the page looks, inside of a sentence: "in all markets", "in Amazon Italy". */
export const inPlaces = (words: string): string => `in ${/^All\b/.test(words) ? `a${words.slice(1)}` : words}`
/** The tile "Waiting for you": what is not known yet, or could not be read, is said, never "nothing". */
export const waitsTile = (n: number, reading: boolean, broken: boolean): { value: string; hint: string; tone: 'warning' | 'success' | 'neutral' } =>
  broken ? (n ? { value: `Over ${count(n)}`, hint: 'some could not be read', tone: 'warning' } : { value: 'Not read', hint: 'something may wait here', tone: 'neutral' })
    : reading ? { value: '…', hint: 'looking for questions', tone: 'neutral' } : n ? { value: count(n), hint: 'look, and say yes or no', tone: 'warning' } : { value: '0', hint: 'nothing waits here', tone: 'success' }
/** All lines as one, of one currency. A number that this person may not see in a line is not in the sum either: absent, never 0. */
export function sumOf<L extends AdsGoalLine & { picked: 'OFF' | 'ASK' | null; waits: number | null }>(rows: readonly L[], id: string, name: string): L {
  const n = (f: (g: L) => number | null | undefined) => rows.reduce((x, g) => x + (f(g) ?? 0), 0), cash = (f: (g: L) => number | undefined) => (rows.some((g) => f(g) === undefined) ? undefined : n(f)), spendCents = cash((g) => g.numbers.spendCents), salesCents = cash((g) => g.numbers.salesCents), known = rows.filter((g) => g.earnedCents != null)
  return { ...rows[0]!, id, name, state: 'runs', picked: null, waits: rows.some((g) => g.waits === null) ? null : n((g) => g.waits), products: n((g) => g.products), budget: { nowCents: cash((g) => (g.state === 'draft' ? 0 : g.budget.nowCents)), shared: false, usedPct: null }, numbers: { spendCents, salesCents, acosPct: spendCents === undefined || salesCents === undefined ? undefined : salesCents ? Math.round((spendCents / salesCents) * 1000) / 10 : null, orders: n((g) => g.numbers.orders), clicks: n((g) => g.numbers.clicks), views: n((g) => g.numbers.views) }, earnedCents: rows.some((g) => g.earnedCents === undefined) ? undefined : known.length === rows.filter((g) => g.state !== 'draft').length ? n((g) => g.earnedCents) : null, changes7d: n((g) => g.changes7d) }
}
/** The two numbers of the picture: never the same one twice, that would be one line drawn two times. */
export const twoOf = <K extends string>(left: K, right: K, others: readonly K[]): [K, K] => [left, right === left ? others.find((k) => k !== left) ?? right : right]
