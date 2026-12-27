/** Sales without VAT by channel, by market and both, from the one book (services/numbers). The rows add up to the total. */
import type { InsightsFilters } from './index.js'
import { change, CHANNEL_LABELS, euro, groups, insightsBook } from './book.js'
import type { Fact } from '../numbers/numbers.js'

export interface BreakdownBucket {
  key: string
  label: string
  revenue: number
  orders: number
  units: number
  deltaPct: number | null
}

export interface ChannelMarketCell {
  channel: string
  market: string
  revenue: number
  orders: number
}

export interface InsightsBreakdown {
  byChannel: BreakdownBucket[]
  byMarket: BreakdownBucket[]
  matrix: ChannelMarketCell[]
  currency: string
}

export async function computeInsightsBreakdown(filters: InsightsFilters): Promise<InsightsBreakdown> {
  const book = await insightsBook(filters)
  const buckets = (keyOf: (fact: Fact) => string | null, label: (key: string) => string): BreakdownBucket[] => {
    const { now, before } = groups(book, (f) => (f.kind === 'SALE' ? keyOf(f) : null))
    return [...now].map(([key, t]) => ({ key, label: label(key), revenue: euro(t.sales), orders: t.orders, units: t.pieces, deltaPct: change(t.sales, before.get(key)?.sales ?? 0) }))
  }
  return {
    byChannel: buckets((f) => f.channel, (key) => CHANNEL_LABELS[key] ?? key),
    byMarket: buckets((f) => f.market, (key) => key),
    matrix: buckets((f) => `${f.channel}|${f.market}`, (key) => key).map((b) => ({ channel: b.key.split('|')[0], market: b.key.split('|')[1], revenue: b.revenue, orders: b.orders })),
    currency: 'EUR',
  }
}
