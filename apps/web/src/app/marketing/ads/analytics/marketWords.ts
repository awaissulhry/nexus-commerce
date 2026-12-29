/**
 * Analytics, the market: the words for what happens to us in a search, the views and filters of the list, the sums of the chosen
 * markets, and old saved links. Pure (`marketWords.vitest.test.ts`).
 */
import { ADS_STEPS, type AdsMarketOf, type AdsMarketWeek, type AdsSearchAct, type AdsSearchRow, type AdsSearchState, type AdsStepCount } from '@nexus/shared/ads-insight'
import { count } from '../campaigns/_manager/format'

export const STEP_NAME: Readonly<Record<(typeof ADS_STEPS)[number], string>> = { seen: 'Seen', clicked: 'Clicked', cart: 'In the cart', bought: 'Bought' }
export const STEP_NAMES = ADS_STEPS.map((s) => STEP_NAME[s])
type TagTone = 'danger' | 'warning' | 'success' | 'neutral'
export const STATE: Readonly<Record<AdsSearchState, { tag: string; tone: TagTone }>> = {
  unseen: { tag: 'Not seen', tone: 'danger' }, low: { tag: 'Too low', tone: 'warning' }, unclicked: { tag: 'Not clicked', tone: 'warning' }, unbought: { tag: 'Not bought', tone: 'warning' },
  dear: { tag: 'Costs too much', tone: 'warning' }, win: { tag: 'You win', tone: 'success' }, unknown: { tag: 'Not known', tone: 'neutral' },
}
export const STATES = Object.keys(STATE) as AdsSearchState[]
export const ACT: Readonly<Record<AdsSearchAct, string>> = { make: 'Make a keyword', raise: 'Raise the bid', product: 'Open product', follow: 'Follow the place' }

/** "9.3%"; tiny but there: "<0.1%", never "0.0%". */
export const partWords = (v: number | null | undefined, digits = 1): string => { if (v == null) return '–'; const p = v * 100, least = 10 ** -digits; return v > 0 && p < least / 2 ? `<${least}%` : `${p.toFixed(digits)}%` }
const pct0 = (v: number) => `${Math.round(v)}%`
/** Why the search stands where it is, in one sentence, from its own numbers. */
export function whyWords(r: Pick<AdsSearchRow, 'state' | 'keywords' | 'off' | 'steps' | 'ads' | 'goalPct' | 'parts'>): string {
  const sold = (r.steps[3]?.ours ?? 0) > 0
  switch (r.state) {
    case 'unseen': return r.off ? 'You have it as a keyword, but it is off' : 'You do not bid on this search'
    case 'low': return r.keywords ? (sold ? 'You sell here, but few buyers see you' : 'You bid here, but few buyers see you') : r.off ? 'Few buyers see you, and your keyword is off' : 'Few buyers see you, and you do not bid on it'
    case 'unclicked': return 'Buyers see you and do not click: look at picture and price'
    case 'unbought': return r.keywords && !r.ads.orders && r.ads.clicks >= 20 ? `${count(r.ads.clicks)} clicks on your ads in 30 days, and no sale: look at the product page` : 'Buyers click and do not buy: look at the product page'
    case 'dear': return r.ads.acosPct != null && r.goalPct !== null ? `Your ads cost more than they may here: ACoS ${pct0(r.ads.acosPct)}, goal ${pct0(r.goalPct)}. A higher bid would cost more, so look at the product first` : 'Your ads cost more here than your goal. A higher bid would cost more, so look at the product first'
    case 'win': return (r.parts[3] ?? 0) > (r.parts[0] ?? 1) ? 'You sell more than your share of views' : 'You hold a good part, and nothing is wrong'
    default: return 'Amazon sent no number of yours for it this week. That is not a zero'
  }
}
export const stepsSay = (r: Pick<AdsSearchRow, 'parts'>): string => STEP_NAMES.map((n, i) => `${n} ${partWords(r.parts[i])}`).join(' · ')
/** "9 of 340": our orders of all orders in the week. */
export const ordersSay = (s: AdsStepCount | undefined): string => (!s ? '–' : s.ours === null ? `– of ${count(s.all)}` : `${count(s.ours)} of ${count(s.all)}`)
export const big = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : count(n))

// ── the list ─────────────────────────────────────────────────────────────────

export const VIEWS = ['all', 'room', 'do', 'win', 'away'] as const
export type View = (typeof VIEWS)[number]
export const viewOf = (raw: string | null): View => ((VIEWS as readonly string[]).includes(raw ?? '') ? (raw as View) : 'all')
export function inView(r: AdsSearchRow, view: View): boolean {
  if (view === 'away') return !!r.away
  if (r.away) return false
  switch (view) {
    case 'room': return r.act === 'make' || r.state === 'low'
    case 'do': return r.act !== 'follow'
    case 'win': return r.state === 'win'
    default: return true
  }
}
export interface Choice { states: string[]; products: string[]; min: string; max: string; nokw: boolean }
export const ANY: Choice = { states: [], products: [], min: '', max: '', nokw: false }
const num = (t: string): number | null => { const n = Number(t.trim().replace(',', '.')); return t.trim() && Number.isFinite(n) ? n : null }
export function chosen(r: AdsSearchRow, c: Choice, productOf: (r: AdsSearchRow) => string): boolean {
  const seen = r.parts[0] == null ? null : r.parts[0] * 100, min = num(c.min), max = num(c.max)
  return (!c.states.length || c.states.includes(r.state)) && (!c.products.length || c.products.includes(productOf(r))) && (min === null || (seen !== null && seen >= min)) && (max === null || (seen !== null && seen <= max)) && (!c.nokw || r.keywords === 0)
}

// ── the sums ─────────────────────────────────────────────────────────────────

/** The markets of a week added at each step; a step nobody has a number of ours for is null. */
export function together(list: ReadonlyArray<readonly AdsStepCount[]>): AdsStepCount[] | null {
  const some = list.filter((s) => s.length === 4)
  return some.length ? ADS_STEPS.map((_, i) => ({ ours: some.some((s) => s[i]!.ours === null) ? null : some.reduce((n, s) => n + s[i]!.ours!, 0), all: some.reduce((n, s) => n + s[i]!.all, 0) })) : null
}
export const partOf = (s: AdsStepCount | undefined): number | null => (!s || s.ours === null || s.all <= 0 ? null : s.ours / s.all)
export interface WeekLine { week: string; parts: Array<number | null>; searches: number; /** Why its parts are left out. */ out: 'too little' | 'read wrong' | 'no report' | null }
/** Week by week over the chosen markets. A week that is not whole in one of them is left out: with a market less, the sum tells of the mix, not of us. A market that never had a whole week does not count for this. */
export function weekLines(markets: readonly AdsMarketOf[]): WeekLine[] {
  const real = markets.filter((m) => m.weeks.some((w) => w.state === 'full')), of = real.length ? real : markets, first = of[0]
  if (!first) return []
  return first.weeks.map(({ week }, i) => {
    const here = of.map((m) => m.weeks[i]!), has = (s: AdsMarketWeek['state']) => here.some((w) => w.state === s), sum = together(here.map((w) => w.steps)), last = i === first.weeks.length - 1
    const out = has('none') ? 'no report' as const : has('broken') ? 'read wrong' as const : has('thin') ? 'too little' as const : null
    return { week, searches: here.reduce((n, w) => n + w.searches, 0), out, parts: (out && !(last && out === 'too little')) || !sum ? ADS_STEPS.map(() => null) : sum.map(partOf) }
  })
}
/** The step at which we lose most, as "At the click"; null when we hold our part. */
export function losesMost(parts: ReadonlyArray<number | null>): string | null {
  const say = ['', 'At the click', 'At the cart', 'At the sale'], lost = parts.map((p, i) => (i && p !== null && parts[i - 1] !== null ? parts[i - 1]! - p : 0)), most = Math.max(...lost)
  return most > 0.003 ? say[lost.indexOf(most)]! : null
}

/** An old link of Analytics, or of the tab "Market share" of Reporting, in the words of today. */
export function fromOld(p: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams(p), tab = p.get('tab'), market = p.get('marketplace') ?? p.get('market')
  if (tab === 'conflicts') out.set('tab', 'ours')
  if (tab === 'coverage' || tab === 'market' || tab === 'market-share') out.delete('tab')
  for (const k of ['marketplace', 'market']) out.delete(k)
  if (market && /^[A-Z]{2}$/.test(market) && !out.has('mks')) out.set('mks', market)
  if (p.get('week') === '') out.delete('week')
  return out
}
