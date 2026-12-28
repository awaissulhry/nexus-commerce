/**
 * ads-insight.ts: Analytics. What buyers search on Amazon, how much of it we get at each step, and what to do about it; and the searches
 * where two of our own campaigns want the same buyer. The API answers with these types (GET /api/advertising/insight/…).
 *
 * A part is 0 to 1; null = Amazon sent no number, never 0. Money is in the smallest unit of its currency, percent is in points.
 */
import type { AdsManagerSetBy } from './ads-manager.js'

/** Seen, clicked, in the cart, bought: the four steps, always in this order. */
export const ADS_STEPS = ['seen', 'clicked', 'cart', 'bought'] as const
/** Ours of all, at one step. `ours` is null when the week was read in a wrong way: the market is known, our part is not. */
export interface AdsStepCount { ours: number | null; all: number }

/**
 * What happens to us in one search.
 *   unseen     we do not bid on it, and almost nobody sees us      low       seen, but little
 *   unclicked  seen and not clicked                                 unbought  clicked and not bought
 *   dear       our ads cost more there than our goal                win       a good part, and nothing is wrong
 *   unknown    Amazon sent no number of ours
 */
export type AdsSearchState = 'unseen' | 'low' | 'unclicked' | 'unbought' | 'dear' | 'win' | 'unknown'
/** The one button of a row: make a keyword · raise the bid · open the product · follow the place. */
export type AdsSearchAct = 'make' | 'raise' | 'product' | 'follow'

/** Our ads in one search, the last 30 days with a report. */
export interface AdsSearchAds { clicks: number; orders: number; spendCents?: number; salesCents?: number; acosPct?: number | null }
export interface AdsSearchRow {
  /** "IT|red lamp". */
  id: string
  market: string
  word: string
  /** How often it was searched in the week; null when Amazon did not say. */
  volume: number | null
  steps: AdsStepCount[]
  /** Our part at each step. */
  parts: Array<number | null>
  /** Keywords of ours with exactly these words that run, and in how many campaigns. */
  keywords: number
  campaigns: number
  /** Keywords with these words that are off, or whose campaign is off. */
  off: number
  /** The bid in the middle of those that run. */
  bidCents?: number | null
  /** Campaigns in which a person or a rule blocks exactly this search. */
  blocked: number
  /** Our products that were seen in it, and the one that was seen most (an ASIN). */
  products: number
  best: string | null
  /** How often our ads stood at the very top, of all the times they could, 0 to 1: the campaigns with this word, 30 days. */
  top: number | null
  /** Of our own ad views in the search, the part at the top. */
  topMix: number | null
  /** Our part of the views, a view low on the page counted as less. null: `noPlace` says why. */
  byPlace: number | null
  noPlace: 'no_keyword' | 'no_views' | 'no_number' | null
  ads: AdsSearchAds
  /** The ACoS goal that holds there, and why the search is where it is. */
  goalPct: number | null
  state: AdsSearchState
  act: AdsSearchAct
  /** It stands on a list of Rank & share. */
  followed: boolean
  /** A person put it away ("Not for me"). */
  away: { at: string; by: string | null; until: string | null } | null
}

/** full: a whole week. thin: Amazon sent far less than usual. broken: our numbers were read in a wrong way. none: no report. */
export type AdsWeekState = 'full' | 'thin' | 'broken' | 'none'
export interface AdsMarketWeek { week: string; state: AdsWeekState; searches: number; steps: AdsStepCount[] }
export interface AdsMarketOf {
  market: string
  currency: string
  /** Twelve weeks, the oldest first; the last one is the week shown. */
  weeks: AdsMarketWeek[]
  /** Our products Amazon counts in this week, of those we advertise there. */
  counted: number
  advertised: number
  /** Our part of the views, counted by place, over the searches where the place is known. */
  byPlace: number | null
  /** A view lower on the page counts this much of one at the top, from our own clicks in 90 days; null: too few clicks to say. */
  lowPlaceCounts: number | null
}
export interface AdsSearchProduct { id: string | null; family: string | null; sku: string | null; name: string | null; image: string | null }
export interface AdsMarketAnswer {
  /** The week shown, by its first day (a Sunday); null: Amazon never sent one. */
  week: string | null
  /** The weeks a person can choose, the newest first. */
  weeks: Array<{ week: string; state: AdsWeekState }>
  markets: AdsMarketOf[]
  rows: AdsSearchRow[]
  products: Record<string, AdsSearchProduct>
  /** What was put away could not be read: then nothing is hidden. */
  awayUnread: boolean
}

export interface AdsSearchLine {
  id: string; campaign: { id: string; name: string }; group: { id: string; name: string }; match: string
  /** The bid it has when nothing holds it low, and its limits in this campaign. */
  bidCents?: number; maxCents?: number | null; minCents?: number | null
  state: 'runs' | 'heldLow' | 'sleeps' | 'paused' | 'archived'
  /** Nexus may write there, and nobody locked its bids. */
  open: boolean
  setBy: AdsManagerSetBy | null
  clicks: number; orders: number; spendCents?: number; salesCents?: number; acosPct?: number | null
}
/** One search: twelve weeks, and our keywords with what sets their bids. */
export interface AdsSearchAnswer {
  market: string
  word: string
  weeks: Array<{ week: string; state: AdsWeekState; seen: number | null; bought: number | null }>
  lines: AdsSearchLine[]
  /** Where exactly this search is blocked. */
  blockedIn: Array<{ id: string; name: string }>
}

// ── we against ourselves ───────────────────────────────────────────────────

/** clear: the second one only costs. look: a person has to decide. unknown: nobody was seen, so nobody knows. */
export type AdsClashClear = 'clear' | 'look' | 'unknown'
export interface AdsClashSide {
  campaign: { id: string; name: string }
  portfolio: string | null
  groups: string[]
  targets: string[]
  bidCents?: number
  /** Percent added at the top of the search. */
  top: number
  views: number; clicks: number; orders: number; spendCents?: number; salesCents?: number; acosPct?: number | null
  /** Other products that its ad group shows too: a stop there hides them as well. */
  alsoSells: number
  /** On. A campaign that is off holds the word and takes no buyer. */
  runs: boolean
}
export interface AdsClash {
  /** "IT|EXACT|<product>|<word>". */
  id: string
  market: string
  currency: string
  word: string
  match: string
  product: { id: string; name: string; sku: string | null; image: string | null } | null
  /** The campaign that stays when nobody chooses another one, and why. */
  stay: string
  why: { by: 'acos' | 'spent' | 'bid'; clicks: number }
  sides: AdsClashSide[]
  /** What the others cost in 30 days. */
  secondCents?: number
  clear: AdsClashClear
  portfolios: number
  /** Two or more of them pay more for the top. */
  bothTop: boolean
  /** A person said "Leave it so". */
  left: { at: string; by: string | null } | null
}
export interface AdsClashesAnswer {
  days: number
  /** Days with numbers of keywords, of these days. */
  read: number
  clashes: AdsClash[]
  totals: Array<{ market: string; currency: string; clashes: number; clear: number; campaigns: number; twoPortfolios: number; spentCents?: number; secondCents?: number }>
  leftUnread: boolean
}

// ── by hour ────────────────────────────────────────────────────────────

export interface AdsHour { hour: number; views: number; clicks: number; orders: number; spendCents?: number; salesCents?: number }
/** One hour of one weekday (0 = Monday), over the days that Amazon sent it. `days` 0: nothing came, which is not a zero. */
export interface AdsHourCell extends AdsHour { weekday: number; days: number }
/** Amazon's numbers of each hour, in Rome time. */
export interface AdsHoursAnswer {
  market: string
  currency: string
  /** Today in Rome, and the last hour of it that came in; null: nothing yet. */
  today: string
  throughHour: number | null
  now: AdsHour[]
  /** The same weekday, one to four weeks ago: the newest first. */
  before: Array<{ day: string; hours: AdsHour[]; /** Until the same hour as today, the last one only as far as it is over. */ soFar: Omit<AdsHour, 'hour'>; whole: Omit<AdsHour, 'hour'> }>
  soFar: Omit<AdsHour, 'hour'>
  heatDays: number
  heat: AdsHourCell[]
  campaigns: Array<{ id: string; name: string; views: number; clicks: number; orders: number; spendCents?: number; salesCents?: number; acosPct?: number | null; budgetCents?: number | null }>
  /** Every market that ever sent hours: today's views and clicks, and how many of today's hours came. */
  markets: Array<{ market: string; views: number; clicks: number; hours: number; lastDay: string | null; /** No campaign is on there: nothing comes, and that is right. */ idle: boolean }>
  /** The hour in Rome at which Amazon's day of a budget begins: 1 in winter, 2 in summer. */
  budgetDayBegins: number
}
