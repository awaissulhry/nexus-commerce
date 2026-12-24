/**
 * The figures of the Performance page, read honestly. Pure, tested.
 *
 * A family is read WHOLE (2026-12-24): the server sums the parent and its variants, so the page no longer says "Available
 * 0" and "no sales" about a family whose variants hold stock and sell. Three rules stay:
 *   - an absent value is "Not known", never 0;
 *   - no sales row is "no sales recorded", never a computed 0 drawn as a measurement;
 *   - money of two currencies is two lines, never one number.
 */
import { channelLabel } from '@/app/listings/_readiness/marketChips'
import type { AnalyticsPayload, CurrencyAmount, TrendPoint } from './types'

export type SalesReading =
  /** Channel rows exist; the totals mean what they say. */
  | {
    kind: 'measured'
    units: number
    revenue: CurrencyAmount[]
    orders: number
    avgDailyUnits: number
    /** 🔴 `null` when the payload did not report it — NOT 0, which would be a clean bill of health. */
    stockoutDays: number | null
  }
  /** No channel row in the window. */
  | { kind: 'noData'; note: string }

export function readSales(payload: AnalyticsPayload): SalesReading {
  const { sales, days } = payload
  if (sales.byChannel.length > 0) {
    return {
      kind: 'measured',
      units: sales.totalUnits,
      revenue: sales.revenue,
      orders: sales.totalOrders,
      avgDailyUnits: sales.avgDailyUnits,
      stockoutDays: typeof sales.stockoutDays === 'number' && Number.isFinite(sales.stockoutDays)
        ? sales.stockoutDays
        : null,
    }
  }
  const who = payload.variantCount > 0 ? `this product or its ${payload.variantCount} ${payload.variantCount === 1 ? 'variant' : 'variants'}` : 'this product'
  return { kind: 'noData', note: `Nexus has no sale of ${who} in the last ${days} days.` }
}

/** `€1,234.50` · `£8.00` · `1,234.50 (currency not known)`. */
export function moneyText(amount: number, currency: string | null): string {
  const digits = { minimumFractionDigits: 2, maximumFractionDigits: 2 }
  if (!currency) return `${amount.toLocaleString('en-GB', digits)} (currency not known)`
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', ...digits }).format(amount) }
  catch { return `${amount.toLocaleString('en-GB', digits)} ${currency}` }
}

/** One line per currency, the largest first; `—` when there is none. */
export const revenueLines = (revenue: readonly CurrencyAmount[]): string[] =>
  revenue.length ? revenue.map((r) => moneyText(r.amount, r.currency)) : ['—']

/** A market's code; `—` for a store that has none; "All markets" for a sale whose market the channel does not say (eBay). */
export function marketWords(marketplace: string | null): string {
  if (!marketplace || marketplace.toUpperCase() === 'GLOBAL') return '—'
  return /GLOBAL$/i.test(marketplace) ? 'All markets' : marketplace.toUpperCase()
}

/** `€169.90` · `€169.90 – €179.90` · `Not set`. */
export function priceRangeText(price: number | null, priceTo: number | null | undefined, currency: string | null): string {
  if (price === null) return 'Not set'
  return priceTo == null || priceTo === price ? moneyText(price, currency) : `${moneyText(price, currency)} – ${moneyText(priceTo, currency)}`
}

/** Where the units are: `147 in your warehouses · 92 at Amazon (FBA)`. Null when there is nothing to split. */
export function stockSplit(own: number | null, amazon: number | null): string | null {
  if (amazon === null) return null
  return own === null ? 'All at Amazon (FBA)' : `${own.toLocaleString('en-GB')} in your warehouses · ${amazon.toLocaleString('en-GB')} at Amazon (FBA)`
}

/**
 * Stock on hand.
 *
 * 🔴 A genuine `0` is a MEASURED zero and must read as 0 — it means out of stock, which is the most
 * actionable number on the page. An ABSENT value must not render as 0, which says the same thing
 * with none of the evidence. `?? 0` collapses the two, and did here until it was caught: the field
 * is undefined exactly when the read failed, so the tab reported "out of stock" precisely when it
 * knew least. Same shape as the empty-list sum in `readSales` at the top of this file.
 */
export function readAvailable(value: number | null | undefined): { text: string; known: boolean } {
  return typeof value === 'number' && Number.isFinite(value)
    ? { text: value.toLocaleString('en-GB'), known: true }
    : { text: 'Not known', known: false }
}

/** Days of cover. `null` is "cannot be calculated", never 0. */
export function readDaysOfInventory(value: number | null): { text: string; known: boolean } {
  return value === null
    ? { text: 'Not known', known: false }
    : { text: `${value.toLocaleString('en-GB')} ${value === 1 ? 'day' : 'days'}`, known: true }
}

/**
 * Stockout risk. `UNKNOWN` is its own state and is never folded into `LOW` — "we do not know"
 * and "you are fine" are opposite messages to an operator deciding whether to reorder.
 */
export function readStockoutRisk(risk: string): { label: string; tone: 'danger' | 'warning' | 'success' | 'neutral' } {
  switch ((risk ?? '').toUpperCase()) {
    case 'HIGH': return { label: 'High', tone: 'danger' }
    case 'MEDIUM':
    case 'MED': return { label: 'Medium', tone: 'warning' }
    case 'LOW': return { label: 'Low', tone: 'success' }
    default: return { label: 'Not known', tone: 'neutral' }
  }
}

export interface TrendReading {
  /** One row per day, for the chart: the day in words, the units, and the average of the seven days up to it. */
  rows: Array<{ day: string; units: number; average: number }>
  max: number
  /** True when there is nothing to draw — the caller shows a sentence, not an empty chart. */
  empty: boolean
}

const dayWords = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

export function readTrend(points: readonly TrendPoint[]): TrendReading {
  const clean = points.filter((p) => typeof p.units === 'number' && Number.isFinite(p.units))
  const rows = clean.map((p, i) => {
    const week = clean.slice(Math.max(0, i - 6), i + 1)
    return { day: dayWords(p.day), units: p.units, average: Math.round((week.reduce((s, w) => s + w.units, 0) / week.length) * 10) / 10 }
  })
  return { rows, max: clean.reduce((m, p) => Math.max(m, p.units), 0), empty: clean.length < 2 || clean.every((p) => p.units === 0) }
}

export interface PriceRowReading {
  key: string
  channel: string
  market: string
  listing: string
  price: string
  priceKnown: boolean
  /** `null` = no buy box price was read here: that is Nexus's own gap, never the seller's "not set". */
  buyBox: string | null
}

/**
 * Each listing's price with the buy box price of its PLACE, joined on (channel, market) — never by array position: a
 * server that leaves out one place shifted every row below it under the wrong label.
 */
export function readPriceRows(pricing: Pick<AnalyticsPayload['pricing'], 'currentPrices' | 'latestBuyBoxPrices'>): PriceRowReading[] {
  const place = (r: { channel: string; marketplace: string | null }) => JSON.stringify([r.channel, r.marketplace ?? ''])
  const byPlace = new Map(pricing.latestBuyBoxPrices.map((b) => [place(b), b]))
  return pricing.currentPrices.map((p, i) => {
    const bb = byPlace.get(place(p))
    return {
      key: `${place(p)}#${i}`,
      channel: channelLabel(p.channel),
      market: marketWords(p.marketplace),
      listing: [p.listing ?? 'Main listing', p.account].filter(Boolean).join(' · '),
      price: priceRangeText(p.price, p.priceTo, p.currency),
      priceKnown: p.price !== null,
      buyBox: bb?.buyBoxPrice != null ? priceRangeText(bb.buyBoxPrice, bb.buyBoxPriceTo, p.currency) : null,
    }
  })
}

/**
 * The Reviews card in words: the star average and count, and — when there is more than one channel, or eBay seller
 * feedback (a % positive, never stars) — one line per channel. Nothing read anywhere → `empty`.
 */
export function readReviews(reviews: AnalyticsPayload['reviews'] | null | undefined): { empty: boolean; stats: Array<{ label: string; value: string }> } {
  if (!reviews) return { empty: true, stats: [] }
  const byChannel = reviews.byChannel ?? []
  if (reviews.reviewCount === 0 && byChannel.every(c => c.count === 0)) return { empty: true, stats: [] }
  const stats: Array<{ label: string; value: string }> = []
  if (reviews.reviewCount > 0) {
    // Amazon gives no rating by API: its stars here are only the reviews a person imported (Reviews ruling 5).
    const amazonStars = byChannel.some(c => c.channel === 'AMAZON' && c.kind === 'stars' && c.count > 0)
    stats.push({ label: amazonStars ? 'Rating · Amazon from imported reviews' : 'Rating', value: reviews.avgRating?.toFixed(1) ?? '—' })
    stats.push({ label: 'Reviews', value: reviews.reviewCount.toLocaleString('en') })
  }
  if (byChannel.length > 1 || byChannel.some(c => c.kind === 'positive')) {
    for (const c of byChannel) {
      if (c.count === 0) continue
      const name = channelLabel(c.channel)
      stats.push(c.kind === 'positive'
        ? { label: `${name} positive · ${c.count.toLocaleString('en')} feedback`, value: c.rating == null ? '—' : `${c.rating.toFixed(1)}%` }
        : { label: `${name} · ${c.count.toLocaleString('en')} ${c.count === 1 ? 'review' : 'reviews'}${c.channel === 'AMAZON' ? ' imported' : ''}`, value: c.rating?.toFixed(1) ?? '—' })
    }
  }
  // The product's open review alerts (any age), as Insights › Alerts counts them.
  stats.push({ label: 'Open alerts', value: String(reviews.recentSpikeCount) })
  return { empty: false, stats }
}
