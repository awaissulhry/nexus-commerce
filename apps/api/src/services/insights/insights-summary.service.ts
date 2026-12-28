/**
 * The headline numbers of the start page: sales without VAT, orders, pieces, refunds, per market and per day. Every number
 * comes from the one book (services/numbers), in euro; an order in a currency without a stored rate stands apart.
 */
import type { InsightsFilters } from './index.js'
import { change, euro, groups, insightsBook } from './book.js'
import { total, type Totals } from '../numbers/numbers.js'

export interface MarketplaceMetrics {
  channel: string         // 'AMAZON' | 'EBAY' | 'SHOPIFY' | ...
  marketplace: string     // 'IT' | 'DE' | 'GLOBAL' | ...
  currency: string        // 'EUR' | 'GBP' | 'USD' | ...
  /** Gross revenue (sum of order totalPrice). Excludes cancelled orders
   *  (DailySalesAggregate already filters status != CANCELLED). */
  revenue: { current: number; previous: number; deltaPct: number | null }
  /** I5 — refunds issued in this window (Return.refundCents grouped by
   *  the order's channel+marketplace). Subtract from revenue for net. */
  refunds: { current: number; previous: number; deltaPct: number | null }
  /** I5 — net revenue = revenue − refunds. */
  netRevenue: { current: number; previous: number; deltaPct: number | null }
  orders: { current: number; previous: number; deltaPct: number | null }
  units: { current: number; previous: number; deltaPct: number | null }
  aov: { current: number; previous: number; deltaPct: number | null }
}

export interface InsightsSummary {
  window: { from: string; to: string }
  compare: { from: string; to: string } | null
  /** PRIMARY revenue currency (largest single-currency revenue contributor
   *  in the window). Drives the headline KPI when a single-currency view
   *  fits. Multi-currency operators should read `byMarketplace` instead. */
  currency: string
  /** Aggregate counts that ARE currency-agnostic (orders, units). Revenue
   *  here is the PRIMARY-CURRENCY-ONLY subset to avoid the mixed-currency
   *  arithmetic that was previously summed as if all currencies were equal. */
  totals: {
    revenue: { current: number; previous: number; deltaPct: number | null }
    /** I5 — refunds (primary-currency-only subset; full breakdown in byMarketplace) */
    refunds: { current: number; previous: number; deltaPct: number | null }
    /** I5 — net = revenue − refunds (primary-currency-only) */
    netRevenue: { current: number; previous: number; deltaPct: number | null }
    orders: { current: number; previous: number; deltaPct: number | null }
    units: { current: number; previous: number; deltaPct: number | null }
    aov: { current: number; previous: number; deltaPct: number | null }
  }
  /** Canonical per-marketplace × per-currency breakdown — use this for
   *  any multi-marketplace seller. Native currency per row; no implicit
   *  conversion. */
  byMarketplace: MarketplaceMetrics[]
  spark: Array<{ date: string; revenue: number; orders: number }>
  filterEcho: {
    channels: string[]
    markets: string[]
    brands: string[]
  }
}

const pair = (now: number, before: number) => ({ current: now, previous: before, deltaPct: change(now, before) })
const metrics = (now: Totals | undefined, before: Totals | undefined) => {
  const money = (of: (t: Totals) => number) => pair(euro(now ? of(now) : 0), euro(before ? of(before) : 0))
  const count = (of: (t: Totals) => number) => pair(now ? of(now) : 0, before ? of(before) : 0)
  return {
    revenue: money((t) => t.sales), refunds: money((t) => t.refunds), netRevenue: money((t) => t.sales - t.refunds),
    orders: count((t) => t.orders), units: count((t) => t.pieces), aov: money((t) => (pricedOrders(t) ? t.sales / pricedOrders(t) : 0)),
  }
}
/** Orders whose money is in the sum: the average leaves out the ones that stand apart. */
export const pricedOrders = (t: Totals) => Math.max(0, t.orders - t.apart.noPrice - t.apart.noRate.reduce((s, x) => s + x.orders, 0))

export async function computeInsightsSummary(filters: InsightsFilters): Promise<InsightsSummary> {
  const book = await insightsBook(filters)
  const markets = groups(book, (f) => `${f.channel}|${f.market}`)
  const days = groups(book, (f) => f.day).now
  return {
    window: book.window,
    compare: book.compareWindow,
    currency: 'EUR',
    totals: metrics(total(book.current), book.compare ? total(book.compare) : undefined),
    byMarketplace: [...markets.now].map(([key, now]) => {
      const [channel, marketplace] = key.split('|')
      return { channel, marketplace, currency: 'EUR', ...metrics(now, markets.before.get(key)) }
    }).sort((a, b) => b.revenue.current - a.revenue.current),
    spark: book.days.map((date) => ({ date, revenue: euro(days.get(date)?.sales ?? 0), orders: days.get(date)?.orders ?? 0 })),
    filterEcho: { channels: filters.channels, markets: filters.markets, brands: filters.brands },
  }
}
