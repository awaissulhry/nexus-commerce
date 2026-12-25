/**
 * Rank & share — the pure half of its reads (read.ts): the twelve weeks, how our products share one search, how good the week
 * of a market is, and what holds one bid line. No database, no clock of its own.
 *
 * Amazon's counts, as every reader of `SearchQueryPerformance` takes them: a count of the whole market stands on every row of a
 * search again, so it is the HIGHEST of them; a count of ours belongs to one product, so ours are added up. No total means no
 * share (null). A week without a row is null as well, never 0.
 */
import { isHeldLow, isStopped, normalBidCents } from '../normal-bid.js'

const WEEK_MS = 7 * 86_400_000
export const WEEKS_SHOWN = 12
export const weekKey = (d: Date) => d.toISOString().slice(0, 10)
export const termKey = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

export interface CountRow {
  startDate: Date
  searchQuery: string
  asin: string | null
  searchQueryVolume: number
  searchQueryRank: number | null
  impressionsTotal: number
  impressionsBrand: number
  clicksTotal: number
  clicksBrand: number
  cartAddsTotal: number
  cartAddsBrand: number
  purchasesTotal: number
  purchasesBrand: number
}

/** `full`: Amazon sent it whole. `thin`: far fewer lines than a normal week. `broken`: it was read in a wrong way. `none`: no report. */
export type WeekState = 'full' | 'thin' | 'broken' | 'none'
export interface WeekFact { week: string; state: WeekState; searches: number; products: number }

/** The `count` weeks that end with `last` (the first day of a week), oldest first; a week without a report is one of them. */
export function weeksUntil(last: Date, count = WEEKS_SHOWN): string[] {
  return Array.from({ length: count }, (_, i) => weekKey(new Date(+last - (count - 1 - i) * WEEK_MS)))
}

export function weekState(rows: number, ours: number, needed: number): WeekState {
  return rows === 0 ? 'none' : ours === 0 ? 'broken' : rows < needed ? 'thin' : 'full'
}

export interface Counts {
  volume: number; views: number; ourViews: number; clicks: number; ourClicks: number
  carts: number; ourCarts: number; orders: number; ourOrders: number
}
export function countsOf(rows: readonly CountRow[]): Counts | null {
  if (!rows.length) return null
  const most = (k: keyof CountRow) => rows.reduce((n, r) => Math.max(n, r[k] as number), 0), sum = (k: keyof CountRow) => rows.reduce((n, r) => n + (r[k] as number), 0)
  return {
    volume: most('searchQueryVolume'), views: most('impressionsTotal'), ourViews: sum('impressionsBrand'), clicks: most('clicksTotal'), ourClicks: sum('clicksBrand'),
    carts: most('cartAddsTotal'), ourCarts: sum('cartAddsBrand'), orders: most('purchasesTotal'), ourOrders: sum('purchasesBrand'),
  }
}
/** 0 to 1; null when the whole market has no count. */
export const part = (ours: number, all: number): number | null => (all > 0 ? Math.min(1, Math.max(0, ours / all)) : null)

/** One product of ours in one search and one week. `score`: Amazon's place of this search among the searches of that product. */
export interface ProductShare { asin: string; share: number | null; clickShare: number | null; views: number; score: number | null }
/** Ours in one search and one week, the one that is seen most first. */
export function productsOf(rows: readonly CountRow[]): ProductShare[] {
  const all = countsOf(rows)
  if (!all) return []
  return rows.filter((r) => r.asin)
    .map((r) => ({ asin: r.asin!, share: part(r.impressionsBrand, all.views), clickShare: part(r.clicksBrand, all.clicks), views: r.impressionsBrand, score: r.searchQueryRank }))
    .sort((a, b) => b.views - a.views || a.asin.localeCompare(b.asin))
}

/** Of one market, for "About these numbers" and for the line above the rules. */
export type MarketState = 'good' | 'older' | 'thin' | 'old' | 'none'
export function marketState(m: { week: string | null; newest: string | null; thin: boolean; ageDays: number | null; mostDays: number }): MarketState {
  if (!m.week) return 'none'
  if (m.ageDays != null && m.ageDays > m.mostDays) return 'old'
  return m.thin ? 'thin' : m.newest && m.newest > m.week ? 'older' : 'good'
}

/** What a bid line does now. A stop of the whole campaign goes first: it gives its bids back by itself. */
export type LineState = 'runs' | 'heldLow' | 'sleeps' | 'paused' | 'archived'
export interface LineFacts {
  status: string; groupStatus: string; campaignStatus: string
  bidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null; bidsSuppressedAt: Date | null
}
/** At or under this a bid is low on purpose (kt6-bid-action.ts KT6_SUPPRESSION_CENTS). */
export const LOW_CENTS = 3
export function lineState(l: LineFacts): LineState {
  const all = [l.status, l.groupStatus, l.campaignStatus]
  if (all.includes('ARCHIVED')) return 'archived'
  if (all.some((s) => s !== 'ENABLED')) return 'paused'
  if (isStopped(l)) return 'heldLow'
  return isHeldLow(l) || l.bidCents <= LOW_CENTS ? 'sleeps' : 'runs'
}

/** The bids behind one search, as the list says them: how many, in how many campaigns, and the one in the middle. */
export interface BidSum { keywords: number; campaigns: number; bidCents: number | null }
export function bidSums(lines: ReadonlyArray<{ term: string; campaignId: string; bidCents: number; suppressedFromBidCents: number | null; baseBidFromCents: number | null }>): Map<string, BidSum> {
  const by = new Map<string, { bids: number[]; camps: Set<string> }>()
  for (const l of lines) {
    const key = termKey(l.term), at = by.get(key) ?? { bids: [], camps: new Set<string>() }
    at.bids.push(normalBidCents(l)); at.camps.add(l.campaignId); by.set(key, at)
  }
  return new Map([...by].map(([key, { bids, camps }]) => {
    // A bid that sleeps says nothing about what the others pay.
    const awake = bids.filter((b) => b > LOW_CENTS).sort((a, b) => a - b)
    return [key, { keywords: bids.length, campaigns: camps.size, bidCents: awake.length ? awake[(awake.length - 1) >> 1]! : null }]
  }))
}
