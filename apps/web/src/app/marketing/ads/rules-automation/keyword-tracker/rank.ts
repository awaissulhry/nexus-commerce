/**
 * The searches of the page Rank & share: one row from the two answers of the server (its list, and the twelve weeks beside it),
 * the chips, the sign "Look at this", and the numbers of the tiles. Pure.
 *
 * A share that is not there is never a 0: "outside" (Amazon counts none of our products in this search), "none this week" (with
 * the last week that had one) and "never" are three different things, and a real 0 is a fourth.
 */
import { cash, plural } from '../_searches/words'
import { dayWords } from '../bid/_shared/format'
import type { Ask, BidSum, SearchRow, ShareAnswer, WeekFact, WeekRow, WeeksAnswer } from './rankTypes'

export const wordKey = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim()
const DAY = 86_400_000
/** "7–13 Dec", "30 Nov–6 Dec": a week by its first day (a Sunday). */
export function weekWords(week: string): string {
  const from = dayWords(week), to = dayWords(new Date(Date.parse(`${week}T00:00:00Z`) + 6 * DAY).toISOString().slice(0, 10))
  const [d1, m1] = from.split(' '), [, m2] = to.split(' ')
  return m1 === m2 ? `${d1}–${to}` : `${from}–${to}`
}
export const lastDay = (week: string): string => dayWords(new Date(Date.parse(`${week}T00:00:00Z`) + 6 * DAY).toISOString().slice(0, 10))
/** Days since the last day of a week. */
export const weekAge = (week: string, now = Date.now()): number => Math.max(0, Math.floor((now - Date.parse(`${week}T00:00:00Z`) - 6 * DAY) / DAY))
/** About when the next week comes: a week later, and Amazon needs about ten days. */
export const nextAbout = (week: string): string => dayWords(new Date(Date.parse(`${week}T00:00:00Z`) + (7 + 6 + 10) * DAY).toISOString().slice(0, 10))

/** "4.6%"; a share that is there but tiny is "<0.1%", never "0.0%". */
export const pct = (v: number | null | undefined, digits = 1): string => { if (v == null) return '–'; const p = v * 100, least = 10 ** -digits; return v > 0 && p < least / 2 ? `<${least}%` : `${p.toFixed(digits)}%` }
export const int = (n: number | null | undefined): string => (n == null ? '–' : Math.round(n).toLocaleString('en-GB'))
/** Points of a change: 0.7, and 0 when it would be written as 0. */
export const points = (pt: number | null | undefined): number | null => (pt == null ? null : Math.abs(pt) < 0.05 ? 0 : Math.round(pt * 10) / 10)

export type NoShare = 'outside' | 'week' | 'never'
export interface Row {
  id: string; q: string; market: string; currency?: string
  /** Null for a word of a list that this week's report does not hold. */
  r: SearchRow | null; w: WeekRow | null
  share: number | null; click: number | null; move: number | null
  /** Weeks between the two numbers, when it is more than one. */
  gapWeeks: number | null
  none: NoShare | null; seen: { week: string; share: number } | null
  searches: number | null; before: number | null; views: number | null
  bids: BidSum | null; branded: boolean
  watched: string[]
  other: boolean; ask: Ask | null
  best: { asin: string; name: string; image: string | null; share: number | null } | null
  products: number
  /** What our ads cost in the week, and in the days of the ads numbers. 0: nothing. Undefined: hidden from this person, which is not 0. */
  spentCents: number | null | undefined; adCents: number | undefined
  /** What these ads brought in the same week. */
  adClicks: number; adOrders: number
  /** Nexus may only read this market. */
  block: string | null
}
export interface Weeks { weeks: WeekFact[]; at: number; before: number }

const BRAND = (words: readonly string[]) => (q: string) => words.includes(q)
/** Every search of the report of this week, and every word of a list that it does not hold. */
export function rowsOf(a: ShareAnswer, x: WeeksAnswer, block: string | null, brand: readonly string[] = [], money = true): Row[] {
  const last = x.weeks.length - 1, before = a.period.prior.asOf ? x.weeks.findIndex((w) => w.week === a.period.prior.asOf) : -1, gap = a.period.prior.gapDays ? Math.round(a.period.prior.gapDays / 7) : 1
  const on = new Map<string, string[]>(); for (const l of x.lists) for (const w of l.words) on.set(w, [...(on.get(w) ?? []), l.id])
  const other = new Set(x.other), asks = new Map([...x.waiting].reverse().map((k) => [k.term, k])), isBrand = BRAND(brand)
  const one = (q: string, r: SearchRow | null): Row => {
    const key = wordKey(q), w = x.rows[key] ?? null, best = w?.best ?? null, p = best ? x.products[best.asin] : undefined
    const measured = r?.state === 'measured' && r.share != null
    // The newest of these weeks that had a number, else the one before them.
    const i = w ? w.shares.reduce<number>((n, s, k) => (s != null && k < last ? k : n), -1) : -1, seen = i >= 0 ? { week: x.weeks[i]!.week, share: w!.shares[i]! } : x.older[key] ?? null
    return {
      id: key, q, market: a.scope.market, r, w, share: measured ? r!.share : null, click: measured ? r!.clickShare : null, move: measured ? points(r!.deltaPt) : null, gapWeeks: gap > 1 ? gap : null,
      none: measured ? null : r?.state === 'not-covered' ? 'outside' : seen ? 'week' : 'never', seen: measured ? null : seen,
      searches: r?.marketVolume ?? w?.searches[last] ?? null, before: before >= 0 ? w?.searches[before] ?? null : null, views: r?.marketImpressions ?? null,
      bids: x.bids[key] ?? null, branded: r?.branded ?? isBrand(key), watched: on.get(key) ?? [], other: other.has(key), ask: asks.get(key) ?? null,
      best: best ? { asin: best.asin, name: p?.sku ?? best.asin, image: p?.image ?? null, share: best.share } : null, products: w?.products ?? r?.asinsCompeting ?? 0,
      spentCents: !money ? undefined : x.spent[key] ? x.spent[key]!.spendCents : 0, adCents: !money ? undefined : r?.ad ? r.ad.spendCents : 0, adClicks: x.spent[key]?.clicks ?? 0, adOrders: x.spent[key]?.orders ?? 0, block,
    }
  }
  const rows = a.rows.map((r) => one(r.query, r)), have = new Set(rows.map((r) => r.id))
  for (const w of on.keys()) if (!have.has(w)) rows.push(one(w, null))
  return rows
}

// ── the chips ──────────────────────────────────────────────────────────────────

export const SHOWS = ['all', 'losing', 'nobid', 'low', 'outbid', 'noclick', 'notbought', 'two', 'wrong', 'waits', 'has', 'none'] as const
export type Show = (typeof SHOWS)[number]
export const SHOW_WORD: Record<Show, string> = { all: 'All', losing: 'Losing share', nobid: 'No bid yet', low: 'Too low', outbid: 'Others pay more', noclick: 'Not clicked', notbought: 'Not bought', two: 'We bid twice', wrong: 'Other product seen', waits: 'Waiting for you', has: 'With a number', none: 'No number' }
/** Nexus has no rule for these two yet: they stand on the page without a number, and say why. */
export const PLANNED: Partial<Record<Show, string>> = { low: 'Planned: Nexus does not know yet what too low is', notbought: 'Planned: Amazon tells almost nothing about sales in one search, so Nexus cannot say it yet' }
/** From this fall on a search counts as "losing": smaller ones are noise. */
export const LOSING_PTS = -0.2
export function fits(r: Row, show: Show): boolean {
  switch (show) {
    case 'all': return true
    case 'losing': return (r.r?.deltaPt ?? 0) <= LOSING_PTS && r.share != null
    case 'nobid': return !!r.r?.unbid && !r.bids
    case 'outbid': return !!r.r?.signals.includes('outbid')
    case 'noclick': return !!r.r?.signals.includes('weak-relevance')
    case 'two': return !!r.r?.signals.includes('cannibalized')
    case 'wrong': return r.other && r.share != null
    case 'waits': return !!r.ask
    case 'has': return r.share != null
    case 'none': return r.share == null
    default: return false
  }
}
export const countsOf = (rows: readonly Row[]): Record<Show, number> => Object.fromEntries(SHOWS.map((s) => [s, rows.filter((r) => fits(r, s)).length])) as Record<Show, number>

// ── "Look at this" ─────────────────────────────────────────────────────────────

export interface Sign { word: string; tone: 'warning' | 'info' | 'positive' | 'neutral'; says: string; next?: string }
/** A share from here on is a strong one, when nothing is wrong with the search. */
export const STRONG = 0.1
export function signOf(r: Row): Sign | null {
  if (r.ask) return { word: 'Waits for you', tone: 'warning', says: `${plural(r.ask.bids, 'bid')} ${r.ask.bids === 1 ? 'waits' : 'wait'} for your yes or no` }
  if (r.share == null) return { word: 'No number', tone: 'neutral', says: 'Amazon sent no share of ours for this search this week. That is not a zero' }
  if (fits(r, 'nobid')) return { word: 'No bid yet', tone: 'info', says: 'Buyers see us there, but we do not bid on it' }
  if (fits(r, 'wrong')) return { word: 'Other product seen', tone: 'warning', says: 'The product that buyers see most is not one of those in our ads for this search', next: 'Look under “Your products”, and put the best one in the ad group that bids here.' }
  if (fits(r, 'outbid')) return { word: 'Others pay more', tone: 'warning', says: 'A click costs us more than usual, and our ads are seen less than usual', next: 'Raise the bid, or leave this search to others.' }
  if (fits(r, 'noclick')) return { word: 'Not clicked', tone: 'warning', says: 'Buyers see our ad, but click somebody else', next: 'Look at the main picture, the price and the stars of your product.' }
  if (fits(r, 'two')) return { word: 'We bid twice', tone: 'warning', says: 'Two or more of our campaigns buy the same search', next: 'Amazon shows only one of them. Choose who stays.' }
  if (r.r?.lowConfidence) return { word: 'Small numbers', tone: 'neutral', says: 'Few people search it, so the share jumps. It goes to the end when you sort by share' }
  if (r.share >= STRONG) return { word: 'You win', tone: 'positive', says: `You hold at least ${STRONG * 100}% of all views, and Nexus found nothing wrong` }
  return null
}

// ── how it is sorted, and what is searched ─────────────────────────────────────

/** For the grid: a row without a number stands at the end, whatever the direction, and small numbers stand before it. */
export function byShare(of: (r: Row) => number | null, small: (r: Row) => boolean) {
  return (_a: unknown, _b: unknown, x: { data?: { r: Row } }, y: { data?: { r: Row } }, down: boolean): number => {
    const a = x.data!.r, b = y.data!.r, rank = (r: Row) => (of(r) == null ? 2 : small(r) ? 1 : 0), d = rank(a) - rank(b)
    return d ? (down ? -d : d) : (of(a) ?? 0) - (of(b) ?? 0)
  }
}
export const searchText = (r: Row): string => `${r.q} ${r.best?.name ?? ''} ${r.best?.asin ?? ''}`
export const change = (now: number | null, before: number | null): number | null => (now == null || !before ? null : ((now - before) / before) * 100)
/** The weeks that the rules use, each once with its markets. */
export function byWeek(used: ReadonlyArray<{ marketplace: string; week: string | null }>): Array<{ week: string; markets: string[] }> {
  const out = new Map<string, string[]>(); for (const u of used) if (u.week) out.set(u.week, [...(out.get(u.week) ?? []), u.marketplace])
  return [...out].map(([week, markets]) => ({ week, markets }))
}
/** Beside "You are seen more" or "less": do more people search it, or fewer? The same number, or no week to compare, is said so. */
export function crowdWords(more: boolean, grew: number | null): string {
  if (grew === null) return 'How many searched it the week before is not known.'
  if (Math.abs(grew) < 0.5) return more ? 'As many people search it as before.' : 'As many people search it as before, but others got the views.'
  if (more) return grew > 0 ? `And more people search it (${changeWords(grew)}).` : 'But fewer people search it now. You hold your place in a smaller market.'
  return grew > 0 ? 'More people search it, but others got the views.' : 'Fewer people search it too. If it is the season, this is normal.'
}
export const changeWords = (p: number | null): string | null => (p == null ? null : Math.abs(p) < 0.5 ? 'same' : `${p >= 0 ? '+' : '−'}${Math.abs(p).toFixed(0)}%`)

// ── the tiles ──────────────────────────────────────────────────────────────────

export interface Totals {
  share: number | null
  /** In points, over the searches that have a number in both weeks. */
  move: number | null
  views: number; middle: number | null
  /** Null when Amazon sent no number of searches for any of them: that is not a zero. */
  searches: number | null; searchesMove: number | null
  shareTrend: Array<number | null>; searchTrend: Array<number | null>
}
/** Of all views in these searches, how many were ours; week by week over the searches that have a number that week. */
export function totalsOf(rows: readonly Row[], weeks: readonly WeekFact[], prior: string | null): Totals {
  const last = weeks.length - 1, before = prior ? weeks.findIndex((w) => w.week === prior) : -1
  const at = (i: number, list: readonly Row[]): number | null => { let ours = 0, all = 0; for (const r of list) { const s = r.w?.shares[i], v = r.w?.views[i]; if (s != null && v) { ours += s * v; all += v } } return all ? ours / all : null }
  const both = before < 0 ? [] : rows.filter((r) => r.w?.shares[last] != null && r.w.shares[before] != null), now = at(last, both), was = before < 0 ? null : at(before, both)
  const sum = (i: number, list: readonly Row[]) => list.reduce((n, r) => n + (r.w?.searches[i] ?? 0), 0), pair = before < 0 ? [] : rows.filter((r) => r.w?.searches[last] != null && r.w.searches[before] != null)
  const known = rows.filter((r) => r.share != null), sorted = known.map((r) => r.share!).sort((a, b) => a - b)
  return {
    share: at(last, known), move: now == null || was == null ? null : points((now - was) * 100), views: known.reduce((n, r) => n + (r.views ?? 0), 0), middle: sorted.length ? sorted[(sorted.length - 1) >> 1]! : null,
    searches: rows.some((r) => r.searches != null) ? rows.reduce((n, r) => n + (r.searches ?? 0), 0) : null, searchesMove: pair.length ? change(sum(last, pair), sum(before, pair)) : null,
    shareTrend: weeks.map((w, i) => (w.state === 'full' || i === last ? at(i, rows) : null)), searchTrend: weeks.map((w, i) => (w.state === 'full' || i === last ? sum(i, rows) || null : null)),
  }
}
/** "3.9 million", "480,000". */
export const big = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : int(n))

/** The bids of a row in words: "5 campaigns, €0.72". */
export const bidsSaid = (r: Row): string => (r.bids ? `${plural(r.bids.campaigns, 'campaign')}${r.bids.bidCents == null && r.bids.bidCents !== undefined ? '' : `, ${cash(r, r.bids.bidCents)}`}` : 'No bid')

/** Amazon gives the share "at the very top" for some campaigns only: from how many it comes. */
export const topFrom = (top: { campaignsWithReading: number; campaignsInScope: number }): string => `${int(top.campaignsWithReading)} of ${plural(top.campaignsInScope, 'campaign')}`
