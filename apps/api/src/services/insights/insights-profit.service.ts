/**
 * The profit report, from the one book (services/numbers): sales without VAT − refunds − channel fees − shipping − ads −
 * product cost. A size without a cost is "not known", never 0: its amount stands apart in `notCounted`, so that
 *   revenue − cogs − fees − shipping − adSpend − refunds − notCounted.amount = netProfit.
 */
import type { InsightsFilters } from './index.js'
import { change, CHANNEL_LABELS, euro, groups, insightsBook } from './book.js'
import { NO_ROW, total, withoutCost, type Totals } from '../numbers/numbers.js'

export interface WaterfallStep {
  key: string
  label: string
  value: number
  kind: 'start' | 'add' | 'sub' | 'total'
}

export interface ProfitBreakdownEntry {
  key: string
  label: string
  revenue: number
  cogs: number
  fees: number
  refunds: number
  adSpend: number
  grossProfit: number
  /** null: no size in here has a known cost. */
  netProfit: number | null
  marginPct: number | null
  unitsSold: number
}

export interface ProfitSkuRow {
  sku: string
  /** For the link to the product. */
  productId: string | null
  productName: string | null
  brand: string | null
  revenue: number
  /** null = the cost is not known: then there is no profit either. Never 0. */
  cogs: number | null
  fees: number
  refunds: number
  adSpend: number
  /** What is left after every cost; null when the cost is not known. */
  grossProfit: number | null
  marginPct: number | null
  unitsSold: number
}

export interface ProfitReport {
  window: { from: string; to: string }
  compare: { from: string; to: string } | null
  currency: string
  totals: {
    revenue: number
    cogs: number
    fees: number
    adSpend: number
    refunds: number
    grossProfit: number
    netProfit: number
    marginPct: number | null
  }
  totalsPrev: {
    revenue: number
    cogs: number
    fees: number
    adSpend: number
    refunds: number
    grossProfit: number
    netProfit: number
    marginPct: number | null
  }
  deltas: {
    revenue: number | null
    cogs: number | null
    fees: number | null
    adSpend: number | null
    refunds: number | null
    grossProfit: number | null
    netProfit: number | null
  }
  waterfall: WaterfallStep[]
  byChannel: ProfitBreakdownEntry[]
  /** I6 — per-(channel, marketplace, currency) P&L in native currency.
   *  Each row stands alone — no implicit conversion across marketplaces. */
  byMarketplace: Array<{
    channel: string
    marketplace: string
    currency: string
    revenue: number
    cogs: number
    fees: number
    grossProfit: number
    netProfit: number | null
    marginPct: number | null
    unitsSold: number
  }>
  bySku: ProfitSkuRow[]
  lossMakers: ProfitSkuRow[]
  feeNotes: { label: string; detail: string }[]
  /** Sizes that sold without a known cost: their sales and what they brought before their cost are in no profit. */
  notCounted: { skus: number; revenue: number; amount: number }
}

const NO_CHANNEL = 'Google and Meta ads'

/** Parts whose real and guessed share the page names. */
const share = (part: { eur: number; real: number }) => (part.eur ? Math.round((part.real / part.eur) * 100) : 100)

export async function computeProfitReport(filters: InsightsFilters): Promise<ProfitReport> {
  const book = await insightsBook(filters, { costs: true })
  const [now, before] = [total(book.current), book.compare ? total(book.compare) : null]
  const row = (t: Totals) => ({
    revenue: euro(t.sales), cogs: euro(t.goods.eur), fees: euro(t.fees.eur + t.shipping.eur), adSpend: euro(t.ads.eur), refunds: euro(t.refunds),
    grossProfit: euro(t.sales - t.goods.eur), netProfit: t.profit === null ? null : euro(t.profit), marginPct: t.margin,
  })
  const totals = (t: Totals | null) => (t ? { ...row(t), netProfit: euro(t.profit ?? 0) } : { revenue: 0, cogs: 0, fees: 0, adSpend: 0, refunds: 0, grossProfit: 0, netProfit: 0, marginPct: null })
  const [a, b] = [totals(now), totals(before)]

  const byChannel = [...groups(book, (f) => f.channel ?? NO_ROW).now].map(([key, t]) => ({ key, label: key === NO_ROW ? NO_CHANNEL : CHANNEL_LABELS[key] ?? key, ...row(t), unitsSold: t.pieces }))
  const byMarketplace = [...groups(book, (f) => (f.channel ? `${f.channel}|${f.market ?? ''}` : null)).now].map(([key, t]) => ({ channel: key.split('|')[0], marketplace: key.split('|')[1], currency: 'EUR', ...row(t), unitsSold: t.pieces }))
  const noCost = withoutCost(book.current)
  const products = book.current.products
  const bySku = [...groups(book, (f) => (f.productId || f.sku ? f.productId ?? `sku:${f.sku}` : null)).now].map(([key, t]): ProfitSkuRow => {
    const product = products.get(key)
    return {
      sku: product?.sku ?? key.replace(/^sku:/, ''), productId: product?.id ?? null, productName: product?.name ?? null, brand: product?.brand ?? null, revenue: euro(t.sales), cogs: noCost.has(key) ? null : euro(t.goods.eur),
      fees: euro(t.fees.eur + t.shipping.eur), refunds: euro(t.refunds), adSpend: euro(t.ads.eur), grossProfit: t.profit === null ? null : euro(t.profit), marginPct: t.margin, unitsSold: t.pieces,
    }
  }).sort((x, y) => (y.grossProfit ?? -Infinity) - (x.grossProfit ?? -Infinity))

  const step = (key: string, label: string, value: number, kind: WaterfallStep['kind']): WaterfallStep => ({ key, label, value, kind })
  return {
    window: book.window,
    compare: book.compareWindow,
    currency: 'EUR',
    totals: a,
    totalsPrev: b,
    deltas: {
      revenue: change(a.revenue, b.revenue), cogs: change(a.cogs, b.cogs), fees: change(a.fees, b.fees), adSpend: change(a.adSpend, b.adSpend), refunds: change(a.refunds, b.refunds),
      grossProfit: change(a.grossProfit, b.grossProfit), netProfit: b.netProfit === 0 ? null : ((a.netProfit - b.netProfit) / Math.abs(b.netProfit)) * 100,
    },
    waterfall: [
      step('revenue', 'Sales without VAT', a.revenue, 'start'),
      step('cogs', 'Product cost', a.cogs, 'sub'),
      step('fees', 'Channel fees', euro(now.fees.eur), 'sub'),
      step('shipping', 'Shipping', euro(now.shipping.eur), 'sub'),
      ...(now.returnLabels.eur ? [step('returnLabels', 'Return labels', euro(now.returnLabels.eur), 'sub')] : []),
      step('ads', 'Ads', a.adSpend, 'sub'),
      step('refunds', 'Refunds', a.refunds, 'sub'),
      ...(now.notCounted ? [step('notCounted', 'Not counted (no cost)', euro(now.notCounted), 'sub')] : []),
      step('net', 'Profit', a.netProfit, 'total'),
    ],
    byChannel,
    byMarketplace: byMarketplace.sort((x, y) => y.revenue - x.revenue),
    bySku: bySku.slice(0, 100),
    lossMakers: bySku.filter((r) => r.grossProfit !== null && r.grossProfit < 0).sort((x, y) => x.grossProfit! - y.grossProfit!).slice(0, 20),
    feeNotes: [
      { label: 'Channel fees', detail: `${share(now.fees)} % real, from the channels' money records; the rest is an estimate from the last 90 days` },
      { label: 'Shipping', detail: `${share(now.shipping)} % real, from the labels; the rest is an estimate` },
      { label: 'Product cost', detail: `${share(now.goods)} % as each order froze it; the rest is the present cost` },
    ],
    notCounted: { skus: noCost.size, revenue: euro(now.notCountedSales), amount: euro(now.notCounted) },
  }
}

export function profitReportToCsv(report: ProfitReport): string {
  const lines: string[] = []
  lines.push(
    ['section', 'key', 'label', 'revenue', 'cogs', 'fees', 'gross_profit', 'net_profit', 'margin_pct', 'units'].join(','),
  )
  for (const c of report.byChannel) {
    lines.push(
      [
        'channel',
        c.key,
        JSON.stringify(c.label),
        c.revenue,
        c.cogs,
        c.fees,
        c.grossProfit,
        c.netProfit ?? '',
        c.marginPct?.toFixed(2) ?? '',
        c.unitsSold,
      ].join(','),
    )
  }
  for (const s of report.bySku) {
    lines.push(
      [
        'sku',
        s.sku,
        JSON.stringify(s.productName ?? ''),
        s.revenue,
        s.cogs ?? 'not known',
        s.fees,
        s.grossProfit ?? 'not known',
        s.grossProfit ?? 'not known',
        s.marginPct?.toFixed(2) ?? '',
        s.unitsSold,
      ].join(','),
    )
  }
  lines.push('')
  lines.push('Totals')
  lines.push(`revenue,${report.totals.revenue}`)
  lines.push(`cogs,${report.totals.cogs}`)
  lines.push(`fees,${report.totals.fees}`)
  lines.push(`ad_spend,${report.totals.adSpend}`)
  lines.push(`refunds,${report.totals.refunds}`)
  lines.push(`gross_profit,${report.totals.grossProfit}`)
  lines.push(`not_counted,${report.notCounted.amount}`)
  lines.push(`net_profit,${report.totals.netProfit}`)
  lines.push(`margin_pct,${report.totals.marginPct?.toFixed(2) ?? ''}`)
  return lines.join('\n')
}
