/** The part Business of Reporting: changes against the days before or last year, the lines of its graph, what is left, the kinds of ads. Pure. */
import type { AdsManagerCampaignLine, AdsManagerKind } from '@nexus/shared/ads-manager'
import type { AdsPlace, AdsPlacesSummary, AdsProfitSum } from '@nexus/shared/ads-places'
import { graphRows, metricsOf, perUnit, splitDays, type Metric } from '../campaigns/_manager/overview'
import { money, percent } from '../campaigns/_manager/format'
import { businessOf, changePct, type Compare } from './address'

export interface By { by: number; unit: '%' | 'pts' }
export interface Changes { shop: By | null; sales: By | null; spend: By | null; tacos: By | null; profit: By | null }
const pct = (by: number | null | undefined): By | null => (by == null ? null : { by, unit: '%' }), pts = (now: number | null | undefined, was: number | null | undefined): By | null => (now == null || was == null ? null : { by: now - was, unit: 'pts' })
const NOTHING: Changes = { shop: null, sales: null, spend: null, tacos: null, profit: null }
/**
 * `other`: the same places in the days it is compared with. Against the days before the server compares day by day (only days it knows on
 * both sides); a profit, and last year, are compared only when both windows know the same number of days: else half a year would look like a fall.
 */
export function changesOf(s: AdsPlacesSummary, other: AdsPlacesSummary | null, how: Compare, currency: string): Changes {
  if (how === 'none') return NOTHING
  const now = businessOf(s, currency), was = other ? businessOf(other, currency) : null, even = !!other && other.shop.read.days === s.shop.read.days, profit = even ? pct(changePct(now.profit, was!.profit)) : null
  if (how === 'before') {
    const shop = s.shop.compare?.sums.find((x) => x.currency === currency), one = s.channels.length === 1 ? s.channels[0]!.sales.find((x) => x.currency === currency) : null
    return { shop: pct(shop?.revenueChangePct), sales: pct(one?.salesChangePct), spend: pct(s.total.compare?.cost?.find((c) => c.currency === currency)?.spendChangePct), tacos: pts(shop?.tacos, shop?.previousTacos), profit }
  }
  if (!was) return NOTHING
  const read = other!.total.read.days === s.total.read.days
  return { shop: even ? pct(changePct(now.shop, was.shop)) : null, sales: read ? pct(changePct(now.sales, was.sales)) : null, spend: read ? pct(changePct(now.spend, was.spend)) : null, tacos: even ? pts(now.tacos, was.tacos) : null, profit }
}
/** Why there is nothing beside the numbers; null: there is. */
export function notCompared(other: AdsPlacesSummary | null, s: AdsPlacesSummary, how: Compare): string | null {
  if (how !== 'year' || !other) return null
  if (!other.total.read.days && !other.shop.read.days) return 'Nexus has no numbers of these days last year.'
  return other.total.read.days !== s.total.read.days || other.shop.read.days !== s.shop.read.days ? 'Nexus knows only a part of these days last year, so some changes are not said.' : null
}

// ── day by day ──────────────────────────────────────────────────────────────────

export const FREE = 'free'
export interface Line { key: string; label: string; show: (v: number) => string }
/** What the graph can draw, the shop first. Sales of two channels are two lines: each counts a sale in its own way. */
export function linesOf(s: AdsPlacesSummary): Metric[] {
  const all = metricsOf(s), at = (k: string) => all.filter((m) => m.key === k), one = s.channels.length === 1 ? s.channels[0]! : null
  const part: Metric[] = one?.hasOwnShop && at('shop').length ? [{ key: 'part', label: 'Part of the ads', show: (v) => percent(v, 0), of: (ds) => { const sales = at(`sales:${one.channel}`)[0]!.of(ds), shop = at('shop')[0]!.of(ds); return sales == null || !shop ? null : (sales / shop) * 100 } }] : []
  return [...at('shop'), ...all.filter((m) => m.key.startsWith('sales:')), ...at('spend'), ...at('tacos'), ...part, ...all.filter((m) => m.key.startsWith('acos:')), ...at('orders'), ...at('clicks')]
}
export const lineOf = (lines: readonly Metric[], asked: string | null, else_: readonly string[]): Metric => lines.find((m) => m.key === asked) ?? else_.flatMap((k) => lines.filter((m) => m.key.startsWith(k)))[0] ?? lines[0]!
type Part = { key: string; label: string }
/** The days with their numbers as an axis says them: money in euros, not in cents. */
export const drawnRows = (days: AdsPlacesSummary['days'], metrics: readonly Metric[]): Array<Record<string, string | number | null>> => graphRows(days, metrics, false).map((r) => ({ ...r, ...Object.fromEntries(metrics.map((m) => [m.key, typeof r[m.key] === 'number' ? (r[m.key] as number) / perUnit(m.key) : null])) }))
/**
 * The rows of the graph, and the parts of its bars. Bars of one channel's shop: what its ads claim, and the rest; on a day on which the ads
 * claim more than the shop sold there is no rest. Bars of the ads cost: by channel or market, as the bar "Where" says.
 */
export function daysOfGraph(s: AdsPlacesSummary, left: Metric, right: Metric): { rows: Array<Record<string, string | number | null>>; parts: Part[] } {
  const rows = drawnRows(s.days, left.key === right.key ? [left] : [left, right])
  if (left.key === 'spend' && s.parts.length > 1) { const split = splitDays(s); return { rows: rows.map((r, i) => ({ ...r, ...Object.fromEntries(Object.entries(split.rows[i] ?? {}).filter(([k]) => k.startsWith('spend_'))) })), parts: split.parts } }
  const one = s.channels.length === 1 ? s.channels[0]! : null
  if (left.key !== 'shop' || !one?.hasOwnShop) return { rows, parts: [] }
  const sales = metricsOf(s).find((m) => m.key === `sales:${one.channel}`)!
  return { rows: rows.map((r, i) => { const shop = typeof r.shop === 'number' ? r.shop : null, ads = sales.of([s.days[i]!]); return shop === null ? r : { ...r, ads: ads === null ? null : ads / perUnit(sales.key), [FREE]: Math.max(0, shop - (ads ?? 0) / perUnit(sales.key)) } }), parts: [{ key: 'ads', label: 'From ads' }, { key: FREE, label: 'Without ads' }] }
}

// ── what is left ────────────────────────────────────────────────────────────────

export interface Step { id: string; kind: 'start' | 'step' | 'total'; label: string; amount: number; note?: string; tone?: 'good' }
/** From all sales to the profit, in cents. The sales nobody knows a cost of leave the way first, so no step hides them. Null: too little is known. */
export function stepsLeft(p: AdsProfitSum | undefined, currency: string): Step[] | null {
  if (!p || p.profitAfterAdsCents == null || p.shopSalesCents === undefined || p.knownSalesCents === undefined || p.profitBeforeAdsCents === undefined || p.spendCents === undefined) return null
  const lost = p.shopSalesCents - p.knownSalesCents
  return [
    { id: 'sales', kind: 'start', label: 'All shop sales', amount: p.shopSalesCents },
    ...(lost > 0 ? [{ id: 'lost', kind: 'step' as const, label: 'Postage, and no cost known', amount: -lost, note: `the cost is known for ${percent(p.costKnownPct, 0)} of the sales` }] : []),
    { id: 'cost', kind: 'step', label: 'Product cost and fees', amount: p.profitBeforeAdsCents - p.knownSalesCents },
    { id: 'ads', kind: 'step', label: 'Ads', amount: -p.spendCents, note: p.shopSalesCents ? `${percent((p.spendCents / p.shopSalesCents) * 100)} of all sales` : undefined },
    { id: 'profit', kind: 'total', label: 'Profit after ads', amount: p.profitAfterAdsCents, ...(p.profitAfterAdsCents > 0 ? { tone: 'good' as const } : {}), note: p.costEstimatedPct > 0 ? `the cost of ${percent(p.costEstimatedPct, 0)} is only an estimate, in ${currency}` : undefined },
  ]
}

// ── by market ───────────────────────────────────────────────────────────────────

export interface MarketRow { id: string; channel: string; name: string; currency: string; total: boolean; spend: number | null; sales: number | null; acos: number | null; orders: number | null; shop: number | null; tacos: number | null }
/** The places, channel by channel, each channel with its own sum: two channels count a sale in two ways, so there is no sum over them. */
export function marketRows(places: readonly AdsPlace[], s: AdsPlacesSummary): MarketRow[] {
  const mine = places.filter((p) => s.choice.places.includes(p.id) && p.hasAds)
  return s.channels.flatMap((c) => {
    const rows = mine.filter((p) => p.channel === c.channel).map((p): MarketRow => {
      const currency = p.sales[0]?.currency ?? p.currency ?? 'EUR', shop = s.shop.byPlace?.find((x) => x.place === p.id && x.currency === currency)
      return { id: p.id, channel: p.channel, name: p.name.replace(`${c.label} `, ''), currency, total: false, spend: p.numbers.cost?.find((x) => x.currency === currency)?.spendCents ?? null, sales: p.sales[0]?.salesCents ?? null, acos: p.sales[0]?.acos ?? null, orders: p.numbers.orders, shop: shop?.grossRevenueCents ?? null, tacos: shop?.tacos ?? null }
    }).sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1))
    if (rows.length < 2) return rows
    const sums = c.sales.map((x): MarketRow => {
      const own = rows.filter((r) => r.currency === x.currency), known = own.filter((r) => r.shop !== null), shop = known.length ? known.reduce((n, r) => n + r.shop!, 0) : null, spent = s.shop.byPlace?.filter((y) => y.currency === x.currency && own.some((r) => r.id === y.place)).reduce((n, y) => n + (y.spendCents ?? 0), 0) ?? 0
      return { id: `${c.channel}:${x.currency}`, channel: c.channel, name: `All ${c.label}${c.sales.length > 1 ? ` in ${x.currency}` : ''}`, currency: x.currency, total: true, spend: c.numbers.cost?.find((y) => y.currency === x.currency)?.spendCents ?? null, sales: x.salesCents ?? null, acos: x.acos ?? null, orders: own.length === rows.length ? c.numbers.orders : own.reduce((n, r) => n + (r.orders ?? 0), 0), shop, tacos: shop ? (spent / shop) * 100 : null }
    })
    return [...rows, ...sums]
  })
}

// ── by kind of ad ───────────────────────────────────────────────────────────────

const KINDS: ReadonlyArray<{ id: string; label: string; of: readonly AdsManagerKind[]; more?: string }> = [
  { id: 'sp', label: 'Product ads', of: ['sp_manual', 'sp_auto'] }, { id: 'sb', label: 'Brand ads', of: ['sb'] }, { id: 'sd', label: 'Display ads', of: ['sd'] }, { id: 'tv', label: 'TV ads', of: ['tv'] },
  { id: 'general', label: 'General', of: ['ebay_general'], more: 'pay when sold' }, { id: 'priority', label: 'Priority', of: ['ebay_priority'], more: 'pay for a click' }, { id: 'smart', label: 'Smart', of: ['ebay_smart'] }, { id: 'offsite', label: 'Offsite ads', of: ['ebay_offsite'] },
  { id: 'google', label: 'Google ads', of: ['google'], more: 'only read' }, { id: 'meta', label: 'Meta ads', of: ['meta'], more: 'only read' }, { id: 'other', label: 'Other', of: ['other'] },
]
export interface KindRow { id: string; label: string; sub: string; spend: number; sales: number; channel: string }
export function kindRows(lines: readonly AdsManagerCampaignLine[], currency: string, shop: (channel: string) => string): KindRow[] {
  return KINDS.flatMap((k): KindRow[] => {
    const own = lines.filter((l) => k.of.includes(l.kind)), paid = own.filter((l) => l.currency === currency), spend = paid.reduce((n, l) => n + (l.numbers.spendCents ?? 0), 0)
    if (!own.length || !spend) return []
    const on = own.filter((l) => l.status === 'on' || l.status === 'sleeping').length
    return [{ id: k.id, label: k.label, channel: own[0]!.channel, spend, sales: paid.reduce((n, l) => n + (l.numbers.salesCents ?? 0), 0), sub: `${shop(own[0]!.channel)} · ${on ? `${on} of ${own.length} run` : `${own.length} ${own.length === 1 ? 'campaign' : 'campaigns'}, none runs`}${k.more ? `, ${k.more}` : ''}` }]
  }).sort((a, b) => b.spend - a.spend)
}
export const cashOf = (currency: string) => (v: number) => money(Math.round(v), currency, true)
