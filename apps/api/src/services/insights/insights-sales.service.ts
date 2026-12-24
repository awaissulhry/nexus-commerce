/**
 * The sales report: without VAT, from the one book (services/numbers). Each group gets the lines that are its own, so the
 * rows of every table add up to the total, also by brand and by type.
 */
import type { InsightsFilters } from './index.js'
import { change, CHANNEL_LABELS, euro, groups, insightsBook } from './book.js'
import { pricedOrders } from './insights-summary.service.js'
import { total, type Fact, type Totals } from '../numbers/numbers.js'

export interface SalesTrendPoint {
  date: string
  revenue: number
  ordersCount: number
  units: number
  revenuePrev?: number
}

export interface SalesBucket {
  key: string
  label: string
  revenue: number
  orders: number
  units: number
  share: number
  deltaPct: number | null
}

export interface ParetoPoint {
  rank: number
  sku: string
  cumulativeRevenue: number
  cumulativeShare: number
}

export interface SalesReport {
  window: { from: string; to: string }
  compare: { from: string; to: string } | null
  currency: string
  totals: {
    revenue: number
    orders: number
    units: number
    aov: number
    refundsValue: number
    returnsCount: number
    /** Not known: no channel's discounts are stored apart. */
    discountValue: number | null
  }
  totalsPrev: {
    revenue: number
    orders: number
    units: number
    aov: number
    refundsValue: number
    returnsCount: number
  }
  trend: SalesTrendPoint[]
  byChannel: SalesBucket[]
  byMarket: SalesBucket[]
  byBrand: SalesBucket[]
  byProductType: SalesBucket[]
  byFulfillment: SalesBucket[]
  matrix: Array<{ channel: string; market: string; revenue: number; orders: number }>
  /** I3 — per-(channel, marketplace, currency) breakdown in native
   *  currency. No mixing — each row stands alone. Sorted by current
   *  revenue desc. */
  byMarketplaceNative: Array<{
    channel: string
    marketplace: string
    currency: string
    revenue: number
    orders: number
    units: number
    aov: number
  }>
  pareto: ParetoPoint[]
  paretoSummary: {
    topNCount: number
    topNShare: number
    skuCount: number
  }
}

const NOT_SAID = 'Not known'

export async function computeSalesReport(filters: InsightsFilters): Promise<SalesReport> {
  const book = await insightsBook(filters)
  const all = total(book.current)
  const allBefore = book.compare ? total(book.compare) : null
  const product = (f: Fact) => (f.productId ? book.current.products.get(f.productId) ?? book.compare?.products.get(f.productId) : undefined)
  const buckets = (keyOf: (fact: Fact) => string | null, label: (key: string) => string = (key) => key): SalesBucket[] => {
    const { now, before } = groups(book, (f) => (f.kind === 'SALE' ? keyOf(f) : null))
    return [...now].map(([key, t]) => ({ key, label: label(key), revenue: euro(t.sales), orders: t.orders, units: t.pieces, share: all.sales > 0 ? t.sales / all.sales : 0, deltaPct: change(t.sales, before.get(key)?.sales ?? 0) }))
  }
  const days = groups(book, (f) => f.day)
  const totals = (t: Totals | null) => ({
    revenue: euro(t?.sales ?? 0), orders: t?.orders ?? 0, units: t?.pieces ?? 0, aov: t && pricedOrders(t) ? euro(t.sales / pricedOrders(t)) : 0, refundsValue: euro(t?.refunds ?? 0), returnsCount: t?.refundedOrders ?? 0,
  })
  const skus = buckets((f) => f.sku).sort((a, b) => b.revenue - a.revenue)
  let running = 0
  const pareto: ParetoPoint[] = skus.map((row, i) => {
    running += row.revenue
    return { rank: i + 1, sku: row.key, cumulativeRevenue: Math.round(running * 100) / 100, cumulativeShare: all.sales > 0 ? (running * 100) / all.sales : 0 }
  })
  const top = pareto.find((p) => p.cumulativeShare >= 0.8) ?? pareto.at(-1)

  // Each market in its own money: only here pounds stay pounds.
  const native = new Map<string, SalesReport['byMarketplaceNative'][number] & { ids: Set<string>; cents: number }>()
  for (const l of book.current.lines) {
    const key = `${l.channel}|${l.market}|${l.currency}`
    const row = native.get(key) ?? { channel: l.channel, marketplace: l.market, currency: l.currency, revenue: 0, orders: 0, units: 0, aov: 0, ids: new Set<string>(), cents: 0 }
    native.set(key, row)
    row.units += l.pieces
    if (l.orderId) row.ids.add(l.orderId); else row.orders += l.orders
    row.cents += l.netCents ?? 0
  }

  return {
    window: book.window,
    compare: book.compareWindow,
    currency: 'EUR',
    totals: { ...totals(all), discountValue: null },
    totalsPrev: totals(allBefore),
    trend: book.days.map((date, i) => ({
      date, revenue: euro(days.now.get(date)?.sales ?? 0), ordersCount: days.now.get(date)?.orders ?? 0, units: days.now.get(date)?.pieces ?? 0,
      revenuePrev: book.compareDays[i] ? euro(days.before.get(book.compareDays[i])?.sales ?? 0) : undefined,
    })),
    byChannel: buckets((f) => f.channel, (key) => CHANNEL_LABELS[key] ?? key),
    byMarket: buckets((f) => f.market),
    byBrand: buckets((f) => product(f)?.brand ?? NOT_SAID),
    byProductType: buckets((f) => product(f)?.type ?? NOT_SAID),
    byFulfillment: buckets((f) => (f.sentByAmazon ? 'FBA' : 'FBM'), (key) => (key === 'FBA' ? 'Sent by Amazon (FBA)' : 'Sent by us')),
    matrix: buckets((f) => `${f.channel}|${f.market}`).map((b) => ({ channel: b.key.split('|')[0], market: b.key.split('|')[1], revenue: b.revenue, orders: b.orders })),
    byMarketplaceNative: [...native.values()].map(({ ids, cents, ...row }) => {
      const orders = row.orders + ids.size
      return { ...row, orders, revenue: euro(cents), aov: orders ? euro(cents / orders) : 0 }
    }).sort((a, b) => b.revenue - a.revenue),
    pareto,
    paretoSummary: { topNCount: top?.rank ?? 0, topNShare: top?.cumulativeShare ?? 0, skuCount: skus.length },
  }
}

export function salesReportToCsv(report: SalesReport): string {
  const rows: string[] = []
  rows.push(
    ['section', 'key', 'label', 'revenue', 'orders', 'units', 'share', 'delta_pct'].join(','),
  )
  function push(section: string, b: SalesBucket) {
    rows.push(
      [
        section,
        JSON.stringify(b.key),
        JSON.stringify(b.label),
        b.revenue.toString(),
        b.orders.toString(),
        b.units.toString(),
        (b.share * 100).toFixed(2),
        b.deltaPct == null ? '' : b.deltaPct.toFixed(2),
      ].join(','),
    )
  }
  for (const b of report.byChannel) push('channel', b)
  for (const b of report.byMarket) push('market', b)
  for (const b of report.byBrand) push('brand', b)
  for (const b of report.byProductType) push('productType', b)
  for (const b of report.byFulfillment) push('fulfillment', b)
  rows.push('')
  rows.push(['date', 'revenue', 'orders', 'units', 'revenue_prev'].join(','))
  for (const p of report.trend) {
    rows.push(
      [
        p.date,
        p.revenue.toString(),
        p.ordersCount.toString(),
        p.units.toString(),
        p.revenuePrev?.toString() ?? '',
      ].join(','),
    )
  }
  return rows.join('\n')
}
