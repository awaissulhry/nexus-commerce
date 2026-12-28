/**
 * Analytics, the market: what happens to us in one search, and the week that is shown. Pure.
 *
 * Every "you lose here" needs enough of the market behind it: when we would expect less than a few clicks or orders from our part of
 * the step before, a low number is chance and nothing is said.
 */
import type { AdsSearchAct, AdsSearchState, AdsStepCount, AdsWeekState } from '@nexus/shared/ads-insight'

export const RULES = {
  /** From this part of the views on we hold a good place; under `seen` almost nobody sees us. */
  good: 0.08, seen: 0.04,
  /** Clicked less than this much of what our views promise; bought less than this much of what our clicks promise. */
  clicked: 0.6, bought: 0.5,
  /** So many clicks and orders have to be expected before a miss counts. */
  clicksNeeded: 10, ordersNeeded: 3,
  /** Our own ads: so many clicks before their cost says something; so many clicks without a sale. */
  adClicks: 10, adClicksNoSale: 20,
} as const

/** 0 to 1; null when either side is not known or the market has none. */
export const partOf = (s: AdsStepCount | undefined): number | null => (!s || s.ours === null || s.all <= 0 ? null : Math.min(1, Math.max(0, s.ours / s.all)))

export interface SearchFacts { steps: AdsStepCount[]; keywords: number; ads: { clicks: number; orders: number; acosPct: number | null }; goalPct: number | null }
export function stateOf({ steps, keywords, ads, goalPct }: SearchFacts): AdsSearchState {
  const [seen, clicked, , bought] = steps, views = partOf(seen), clicks = partOf(clicked), orders = partOf(bought)
  if (views === null) return 'unknown'
  // Our own money goes first: nobody is told to pay more where the ads already cost too much.
  if (keywords > 0 && ads.orders === 0 && ads.clicks >= RULES.adClicksNoSale) return 'unbought'
  if (keywords > 0 && goalPct !== null && ads.acosPct !== null && ads.clicks >= RULES.adClicks && ads.acosPct > goalPct) return 'dear'
  if (clicks !== null && clicked!.all * views >= RULES.clicksNeeded && clicks < views * RULES.clicked) return 'unclicked'
  if (orders !== null && clicks !== null && bought!.all * clicks >= RULES.ordersNeeded && orders < clicks * RULES.bought) return 'unbought'
  if (views >= RULES.good) return 'win'
  return keywords === 0 && views < RULES.seen ? 'unseen' : 'low'
}
/** The button of a row. A bid is raised only where a keyword of ours runs. */
export const actOf = (state: AdsSearchState, keywords: number): AdsSearchAct =>
  state === 'unclicked' || state === 'unbought' || state === 'dear' ? 'product' : state === 'win' || state === 'unknown' ? 'follow' : keywords > 0 ? 'raise' : 'make'

export interface MarketWeeks { market: string; periods: ReadonlyArray<{ week: string; state: AdsWeekState }>; /** The newest whole week of this market, or the newest one it has. */ best: { week: string; whole: boolean } | null }
/** One week for all chosen markets: the one asked for, else the newest whole one of any, else the newest there is. */
export function weekFor(markets: readonly MarketWeeks[], asked: string | null): string | null {
  if (asked && markets.some((m) => m.periods.some((p) => p.week === asked))) return asked
  const best = markets.flatMap((m) => m.best ?? []), whole = best.filter((b) => b.whole), from = whole.length ? whole : best
  return from.length ? from.map((b) => b.week).sort().at(-1)! : null
}
const WORST: readonly AdsWeekState[] = ['full', 'thin', 'broken', 'none']
/** The weeks to choose from, the newest first. A week that is not whole in one of the markets says so. */
export function weeksOf(markets: readonly MarketWeeks[], most: number): Array<{ week: string; state: AdsWeekState }> {
  const by = new Map<string, AdsWeekState>()
  for (const m of markets) for (const p of m.periods) { const was = by.get(p.week); if (!was || WORST.indexOf(p.state) > WORST.indexOf(was)) by.set(p.week, p.state) }
  return [...by].map(([week, state]) => ({ week, state })).sort((a, b) => (a.week < b.week ? 1 : -1)).slice(0, most)
}
