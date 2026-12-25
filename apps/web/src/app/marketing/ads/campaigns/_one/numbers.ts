/** The six numbers of one campaign, ad group or portfolio, with their change and one plain sentence each. Pure (`one.vitest.test.ts`). */
import type { AdsManagerNumbers } from '@nexus/shared/ads-manager'
import type { AdsOneAbout } from '@nexus/shared/ads-one'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import { DASH, count, money, percent } from '../_manager/format'
import { metricsOf, RULE_WORDS, type Tile } from '../_manager/overview'

export const shortName = (name: string): string => name.split(/[ ,|]/)[0] ?? name

const pct = (now: number | null, before: number | null): number | null => (now == null || !before ? null : ((now - before) / before) * 100)
/** The change of a number made of two sums, on the days both sides were read. */
function sides(s: AdsPlacesSummary) {
  const c = s.total.compare, sales = s.channels[0]?.sales[0]
  if (!c) return null
  const cost = c.cost[0]
  return {
    cost: cost?.spendChangePct ?? null, sales: sales?.salesChangePct ?? null, orders: c.orders?.pct ?? null, views: c.views?.pct ?? null,
    acos: cost && sales?.salesCents && sales.previousSalesCents ? (cost.spendCents / sales.salesCents - cost.previousSpendCents / sales.previousSalesCents) * 100 : null,
    cpc: cost && c.clicks?.now && c.clicks.before ? pct(cost.spendCents / c.clicks.now, cost.previousSpendCents / c.clicks.before) : null,
  }
}

export interface OneNumbers { n: AdsManagerNumbers; currency: string | null; summary: AdsPlacesSummary; ebay: boolean; about: AdsOneAbout | null; /** Whole money: a portfolio. */ whole?: boolean; /** The campaign's own target. */ goal?: number | null; offsite?: boolean }
export function oneTiles({ n, currency, summary: s, ebay, about, whole, goal, offsite }: OneNumbers): Tile[] {
  const d = sides(s), metrics = metricsOf(s), channel = s.channels[0]?.channel ?? (ebay ? 'EBAY' : 'AMAZON'), shop = ebay ? 'eBay' : 'Amazon'
  const values = (k: string) => { const m = metrics.find((x) => x.key === k); return m ? s.days.flatMap((x) => m.of([x]) ?? []) : [] }
  const change = (by: number | null | undefined, up: boolean | null, unit: '%' | 'pts' = '%'): Tile['change'] => (by == null ? null : { by, unit, good: up == null || Math.abs(by) < 0.05 ? null : up ? by > 0 : by < 0 })
  const m = (v: number | null) => money(v, currency, whole), accent = (i: number) => `var(--nds-viz-cat-${i})`, name = about?.product ? shortName(about.product.name) : null
  const partly = s.total.read.days < s.total.read.of ? `${s.total.read.days} of ${s.total.read.of} days read` : null
  const limit = about?.losesOver ? `loses money over ${percent(about.losesOver.min, 0)}` : null
  return [
    { key: 'spend', label: ebay ? 'Ad fees' : 'Spend', value: m(n.spendCents), hint: partly ?? (offsite ? 'on Google and other sites' : name && about?.sharePct != null ? `${percent(about.sharePct, 0)} of ${name} on ${shop}` : `${s.window.days} days`), change: change(d?.cost, null), values: values('spend'), accent: accent(1), graph: true },
    { key: `sales:${channel}`, label: 'Sales from ads', value: m(n.salesCents), hint: s.channels[0] ? RULE_WORDS[s.channels[0].salesRule] : '', change: change(d?.sales, true), values: values(`sales:${channel}`), accent: accent(2), graph: true },
    { key: `acos:${channel}`, label: 'ACoS', value: n.acos == null ? (n.spendCents == null ? DASH : 'No sale') : percent(n.acos), hint: goal != null ? `goal: ${percent(goal, 0)}` : limit ?? 'ads cost of the sales', change: change(d?.acos, false, 'pts'), values: values(`acos:${channel}`), accent: accent(3), graph: true },
    { key: 'orders', label: 'Orders', value: count(n.orders), hint: whole ? `${count(n.clicks)} clicks` : n.cvr == null ? 'no click yet' : `${percent(n.cvr, 1)} of the clicks`, change: change(d?.orders, true), values: values('orders'), accent: accent(4), graph: true },
    { key: 'cpc', label: 'Price of a click', value: money(n.cpcCents, currency), hint: `${count(n.clicks)} clicks`, change: change(d?.cpc, false), values: values('cpc'), accent: accent(5), graph: true },
    { key: 'views', label: 'Views', value: count(n.views), hint: n.ctr == null ? 'nobody saw it' : `${percent(n.ctr, 2)} clicked`, change: change(d?.views, true), values: values('views'), accent: accent(6), graph: true },
  ]
}
/** "Same as at Amazon, 12 min ago". */
export function agoWords(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 48 * 60 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`
}
