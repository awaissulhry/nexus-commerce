/**
 * The numbers of the Overview: the tiles for the chosen places, the days of the chart, and how old they are. Pure
 * (`numbers.vitest.test.ts`). Ads cost, clicks, views and orders add up over channels. Sales and ACoS stand for each channel, because
 * each shop counts a sale in its own way. Two currencies are two amounts; a chart draws the biggest one and says so.
 */
import type { AdsOverviewDaySort, AdsOverviewFlag, AdsOverviewGaps, AdsOverviewProfit } from '@nexus/shared/ads-overview'
import type { AdsChannelPart, AdsPlace, AdsPlacesDay, AdsPlacesSummary, AdsSalesRule } from '@nexus/shared/ads-places'
import { euro, euro0, int, many, pct } from '../../_parts/money/format'
import { listOf, sideBySide } from '../../_parts/words'
import { dayWords } from '../../campaigns/_manager/format'
import { seesCost, seesSpend } from '../../campaigns/_manager/overview'
import { NEEDS_MARGINS, NEEDS_MONEY } from '../../_shared/whole'

export const SOLD: Readonly<Record<AdsSalesRule, string>> = { amazon_7_days_after_click: 'up to 7 days after a click', ebay_30_days_after_any_click: 'up to 30 days after any click', google_account_rules: 'by the rules of the Google account', meta_ad_set_rules: 'by the rules of each ad set' }
export const COLOR: Readonly<Record<string, string>> = { AMAZON: 'var(--nds-viz-cat-1)', EBAY: 'var(--nds-viz-cat-2)', GOOGLE: 'var(--nds-viz-cat-4)', META: 'var(--nds-viz-cat-6)' }
export const colorOf = (channel: string): string => COLOR[channel] ?? 'var(--nds-viz-cat-5)'
export const COST = 'var(--nds-viz-cat-3)'

export type ChartView = 'money' | 'share' | 'clicks' | 'views' | 'profit'
/** The orders of the list "Each product each day": the server sorts it, by every number it shows. */
export const DAY_ORDERS: ReadonlyArray<{ value: `${AdsOverviewDaySort}.${'asc' | 'desc'}`; label: string }> = [
  { value: 'date.desc', label: 'Newest day first' }, { value: 'date.asc', label: 'Oldest day first' }, { value: 'profit.asc', label: 'Least profit first' }, { value: 'profit.desc', label: 'Most profit first' },
  { value: 'margin.asc', label: 'Lowest margin first' }, { value: 'margin.desc', label: 'Highest margin first' }, { value: 'sales.desc', label: 'Most sales first' }, { value: 'units.desc', label: 'Most sold first' },
  { value: 'ads.desc', label: 'Most ads cost first' }, { value: 'product.desc', label: 'Most product cost first' }, { value: 'fees.desc', label: 'Most fees first' },
]
export const CHARTS: ReadonlyArray<{ value: ChartView; label: string }> = [{ value: 'money', label: 'Sales' }, { value: 'share', label: 'Cost of 100 €' }, { value: 'clicks', label: 'Clicks' }, { value: 'views', label: 'Views' }, { value: 'profit', label: 'Profit' }]
export interface Delta { value: string; /** null: neither good nor bad. */ good: boolean | null }
export interface Tile { key: string; label: string; tip?: string; value: string; hint: string; accent: string; delta: Delta | null; chart: ChartView | null; trend?: number[]; win?: string }

/** "+6.2%", "−0.4 pts"; null: nothing to compare. `up`: is more of it good? */
export function deltaOf(by: number | null | undefined, up: boolean | null, unit: '%' | ' pts' = '%'): Delta | null {
  if (by == null || !Number.isFinite(by)) return null
  const n = Math.abs(by) >= 1000 ? Math.round(Math.abs(by)).toLocaleString('en-GB') : Math.abs(by).toFixed(1), flat = Number(n) === 0
  return { value: `${flat ? '' : by > 0 ? '+' : '−'}${n}${unit}`, good: flat || up === null ? null : by > 0 === up }
}
export const mainCurrency = (s: AdsPlacesSummary): string => s.total.numbers.cost?.[0]?.currency ?? s.shop.sums[0]?.currency ?? 'EUR'
const amounts = (xs: ReadonlyArray<{ currency: string; cents?: number | null }>): string => sideBySide(xs.filter((x) => x.cents != null).map((x) => euro0(x.cents!, x.currency))) || '–'
/** What is taken out for a person who may not see it says nothing: a dash. */
export const costWords = (cost: ReadonlyArray<{ currency: string; spendCents?: number }> | undefined): string => amounts((cost ?? []).map((c) => ({ currency: c.currency, cents: c.spendCents })))

/** What stays after all costs, in one amount for each currency; null: too few costs are known, or no shop is chosen. */
export const profitOf = (s: AdsPlacesSummary): Array<{ currency: string; cents: number }> | null => { const x = (s.shop.profit?.sums ?? []).filter((p) => p.profitAfterAdsCents != null); return x.length ? x.map((p) => ({ currency: p.currency, cents: p.profitAfterAdsCents! })) : null }

/** The shops whose sales with and without ads are known here: a sum of "all sales" is only about them. */
export const shopsCounted = (s: AdsPlacesSummary): string[] => s.channels.filter((c) => c.hasOwnShop && s.shop.places.some((p) => p.toUpperCase().startsWith(`${c.channel}-`))).map((c) => c.label)

/** `gaps`: the campaigns that are on, and the listings with an ad, when they are read. */
export function tilesOf(s: AdsPlacesSummary, more: { gaps: AdsOverviewGaps | null }): Tile[] {
  const cur = mainCurrency(s), see = seesSpend(s), cost = see ? s.total.numbers.cost ?? [] : [], cmp = s.total.compare, one = s.channels.length === 1 ? s.channels[0]! : null, ebay = one?.channel === 'EBAY', n = s.total.numbers
  const of = (c: AdsChannelPart) => c.sales.find((x) => x.currency === cur) ?? c.sales[0] ?? null, day = (f: (d: AdsPlacesDay) => number | null | undefined) => s.days.flatMap((d) => f(d) ?? [])
  const states = one ? more.gaps?.campaigns?.find((c) => c.channel === one.channel) : null, partly = s.total.read.days < s.total.read.of && s.total.read.of ? '. Not all days are read yet' : ''
  const spend: Tile = {
    key: 'spend', label: ebay ? 'Ad fees' : 'Ads cost', value: costWords(cost), accent: COST, delta: deltaOf(cmp?.cost?.find((c) => c.currency === cur)?.spendChangePct, null), chart: 'money',
    hint: (!see ? NEEDS_MONEY : one ? (states ? `${many(states.on, 'campaign')} on, ${int(states.paused)} paused` : one.label) : s.channels.filter((c) => c.numbers.cost?.length).map((c) => `${c.label} ${costWords(c.numbers.cost)}`).join(' · ')) + partly, ...(one ? { trend: day((d) => d.numbers.cost?.find((c) => c.currency === cur)?.spendCents).map((v) => v / 100) } : {}),
  }
  const sales = (c: AdsChannelPart): Tile => {
    const x = of(c)
    return { key: `sales:${c.channel}`, label: one ? (ebay ? 'Sales with an ad' : 'Sales from ads') : `Sales from ${c.label} ads`, value: amounts(c.sales.map((y) => ({ currency: y.currency, cents: y.salesCents }))), accent: colorOf(c.channel), delta: deltaOf(x?.salesChangePct, true), chart: 'money',
      hint: !see ? NEEDS_MONEY : one ? `Sold ${SOLD[c.salesRule]}` : `${x?.acos == null ? 'No sale from an ad' : `ACoS ${pct(x.acos, 1)}`} · sold ${SOLD[c.salesRule]}`, ...(one ? { trend: day((d) => d.sales.find((y) => y.channel === c.channel && y.currency === cur)?.salesCents).map((v) => v / 100) } : {}) }
  }
  const profit = profitTile(s)
  if (one) {
    const x = of(one), was = x?.previousSalesCents ? (one.compare?.cost?.find((c) => c.currency === x.currency)?.previousSpendCents ?? null) : null, before = was != null && x?.previousSalesCents ? (was / x.previousSalesCents) * 100 : null, spent = cost.find((c) => c.currency === x?.currency)?.spendCents ?? 0
    const orders: Tile = { key: 'orders', label: ebay ? 'Sold' : 'Orders from ads', value: n.orders == null ? '–' : int(n.orders), accent: 'var(--nds-viz-cat-5)', delta: deltaOf(cmp?.orders?.pct, true), chart: 'clicks', hint: n.clicks ? `${int(n.clicks)} clicks, ${pct(((n.orders ?? 0) / n.clicks) * 100, 1)} of them buy` : 'No click yet' }
    const covered = more.gaps?.covered
    return [
      spend, sales(one), { key: 'acos', label: ebay ? 'Fees out of these sales' : 'ACoS', value: pct(x?.acos, 1), accent: 'var(--nds-viz-cat-4)', delta: before == null || x?.acos == null ? null : deltaOf(x.acos - before, false, ' pts'), chart: 'share', hint: !see ? NEEDS_MONEY : spent && x?.salesCents ? `${euro(100, x.currency)} of ${ebay ? 'fees' : 'ads'} brought ${euro(Math.round((x.salesCents / spent) * 100), x.currency)}` : 'No sale from an ad' },
      orders, ...(profit ? [profit] : []),
      ...(ebay && covered ? [{ key: 'covered', label: 'Listings with an ad', value: `${covered.withAd} of ${covered.live}`, accent: 'var(--nds-viz-cat-6)', delta: null, chart: null, win: 'gap-no_ad', hint: covered.live > covered.withAd ? `${many(covered.live - covered.withAd, 'is', 'are')} for sale without an ad` : 'All that are for sale have one' } satisfies Tile] : []),
      { key: 'views', label: 'Seen', value: n.views == null ? '–' : big(n.views), accent: 'var(--nds-viz-cat-6)', delta: deltaOf(cmp?.views?.pct, true), chart: 'views', hint: n.views && n.clicks != null ? `${pct((n.clicks / n.views) * 100, 2)} of the views become a click` : 'Not read' },
    ]
  }
  const shop = s.shop.sums.find((x) => x.currency === cur) ?? s.shop.sums[0], was = s.shop.compare?.sums.find((x) => x.currency === shop?.currency), others = s.shop.sums.filter((x) => x !== shop), out = s.channels.filter((c) => !c.hasOwnShop).map((c) => c.label), own = shopsCounted(s), less = own.length < s.channels.filter((c) => c.hasOwnShop).length
  return [
    spend, ...s.channels.filter((c) => c.sales.length || c.numbers.cost?.length).slice(0, 4).map(sales),
    ...(shop ? [{ key: 'tacos', label: 'Ads cost out of all sales', value: shop.tacos === undefined ? '–' : [shop, ...others].map((x) => pct(x.tacos, 1)).join(' · '), accent: 'var(--nds-viz-cat-4)', delta: was?.tacos != null && was.previousTacos != null ? deltaOf(was.tacos - was.previousTacos, false, ' pts') : null, chart: 'share' as const, hint: shop.tacos === undefined ? (see ? 'You need the permission to see the sales of the shop' : NEEDS_MONEY) : `Of ${amounts(s.shop.sums.map((x) => ({ currency: x.currency, cents: x.grossRevenueCents })))} shop sales${out.length || less ? ` on ${listOf(own)}` : ''}`,
      ...(shop.tacos === undefined ? {} : { tip: `${costWords(s.shop.sums)} of ads out of ${amounts(s.shop.sums.map((x) => ({ currency: x.currency, cents: x.grossRevenueCents })))} of all orders on ${listOf(own)}, with and without ads. Also called TACoS.${out.length ? ` ${listOf(out)} sell in your own shop, so they are not in it.` : ''}${less ? ` The shop sales of ${listOf(s.channels.filter((c) => c.hasOwnShop && !own.includes(c.label)).map((c) => c.label))} are not in Nexus.` : ''}` }) }] : []),
    ...(profit ? [profit] : []),
    ...(shop ? [] : [{ key: 'clicks', label: 'Clicks', value: n.clicks == null ? '–' : int(n.clicks), accent: 'var(--nds-viz-cat-5)', delta: deltaOf(cmp?.clicks?.pct, true), chart: 'clicks' as const, hint: n.clicks && !see ? `${int(n.views ?? 0)} views` : n.clicks && cost[0]?.spendCents != null ? `${euro(Math.round(cost[0].spendCents / n.clicks), cost[0].currency)} for a click. ${int(n.views ?? 0)} views` : 'No click yet' }]),
  ]
}
export const big = (v: number): string => (v >= 10_000_000 ? `${(v / 1_000_000).toFixed(0)} M` : v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)} M` : int(v))
function profitTile(s: AdsPlacesSummary): Tile | null {
  const p = s.shop.profit
  if (!p) return null
  const sums = p.sums, known = profitOf(s), base = { key: 'profit', label: 'Profit after ads', accent: 'var(--nds-success)', delta: null, chart: 'profit' as const, tip: `What stays of all shop sales after product cost, fees and all ads.${p.notTakenOff.length ? ` ${listOf(p.notTakenOff.map((x) => (x === 'vat' ? 'VAT' : 'what buyers sent back')))} ${p.notTakenOff.length > 1 ? 'are' : 'is'} not taken off yet.` : ''}` }, left = [...new Set(p.leftOut.filter((x) => x.why !== 'no_own_shop').map((x) => x.place.split('-')[0]))].map((c) => (c === 'ebay' ? 'eBay' : 'Amazon'))
  if (!sums.length) return null
  if (sums.some((x) => x.profitAfterAdsCents === undefined)) return { ...base, value: '–', hint: NEEDS_MARGINS, chart: null }
  const pctKnown = Math.min(...sums.map((x) => x.costKnownPct)), guess = Math.max(...sums.map((x) => x.costEstimatedPct)), gross = s.shop.sums.find((x) => x.currency === sums[0]!.currency)?.grossRevenueCents, without = left.length ? `. ${listOf([...new Set(left)])} is not in it` : ''
  if (!known) return { ...base, value: 'Not known', hint: `Only ${pct(pctKnown)} of the sales have a known product cost. Enter the costs, then you see it`, win: 'gap-cost', chart: null }
  return { ...base, value: amounts(known), hint: `${p.places.length && gross && !left.length && known.length === 1 ? `${pct((known[0]!.cents / gross) * 100)} of the shop sales, after all costs` : 'After product cost, fees and ads'}${without}${pctKnown < 99.5 ? `. The cost is known for ${pct(pctKnown)} of the sales` : ''}${guess >= 0.5 ? `. For ${pct(guess)} it is an estimate` : ''}` }
}

// ── the days ──────────────────────────────────────────────────────────────────────────────────

export type Row = Record<string, number | string>
/**
 * One row for each day, in whole units of one currency. A day nobody read has no number: a 0 would say that nothing was sold. `part_<key>`:
 * the ads cost of a channel or a market, when the page is split.
 */
export function rowsOf(s: AdsPlacesSummary, currency: string, profit: AdsOverviewProfit | null): Row[] {
  const left = new Map((profit?.days ?? []).map((d) => [d.date, d.sums.find((x) => x.currency === currency)?.profitCents ?? null])), top = partsOf(s).map((p) => p.key)
  return s.days.map((d): Row => {
    const row: Row = { day: dayWords(d.date), date: d.date }, put = (k: string, v: number | null | undefined) => { if (v != null) row[k] = v }, was = d.numbers.clicks != null || !!d.numbers.cost?.length, see = seesCost(d.numbers), spent = (n: { cost?: Array<{ currency: string; spendCents?: number }> } | undefined) => (n?.cost?.find((c) => c.currency === currency)?.spendCents ?? 0) / 100
    if (was) { if (see) put('spend', spent(d.numbers)); put('orders', d.numbers.orders); put('clicks', d.numbers.clicks); put('views', d.numbers.views) }
    for (const x of d.sales) if (x.currency === currency && x.salesCents !== undefined) { put(`sales_${x.channel}`, x.salesCents / 100); put(`acos_${x.channel}`, x.acos) }
    if (was && see) for (const k of top) put(`part_${k}`, k === REST ? s.parts.slice(5).reduce((a, p) => a + spent(d.parts[p.key]), 0) : spent(d.parts[k]))
    const p = left.get(d.date); if (p != null) row.profit = p / 100
    return row
  })
}
const REST = 'rest'
/** The parts of a split page: more than 6 are the 5 largest and the rest. */
export const partsOf = (s: AdsPlacesSummary): Array<{ key: string; label: string }> => (s.parts.length > 6 ? [...s.parts.slice(0, 5).map((p) => ({ key: p.key, label: p.label })), { key: REST, label: `${s.parts.length - 5} more` }] : s.parts.map((p) => ({ key: p.key, label: p.label })))
/** Two days are the least a line can be drawn of. */
export const enough = (rows: readonly Row[], keys: readonly string[]): boolean => rows.filter((r) => keys.some((k) => typeof r[k] === 'number')).length >= 2

// ── how old the numbers are ────────────────────────────────────────────────────────────────────────

const when = (iso: string, now: Date) => { const d = new Date(iso), at = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), yesterday = new Date(now.getTime() - 86_400_000); return d.toDateString() === now.toDateString() ? `today at ${at}` : d.toDateString() === yesterday.toDateString() ? `yesterday at ${at}` : `on ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}` }
/** "Changes are against the 30 days before… Amazon was read today at 14:05, eBay today at 04:35. …" */
export function ageOf(s: AdsPlacesSummary, places: readonly Pick<AdsPlace, 'id' | 'channel' | 'hasAds' | 'lastReadAt'>[], now = new Date()): string {
  const c = s.comparison, mine = places.filter((p) => p.hasAds && s.choice.places.includes(p.id)), long = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  const read = s.channels.map((ch) => { const at = mine.filter((p) => p.channel === ch.channel).map((p) => p.lastReadAt).filter((x): x is string => !!x).sort().at(-1); return `${ch.label} ${at ? `was read ${when(at, now)}` : 'was not read yet'}` })
  const late = [...(s.channels.some((x) => x.channel === 'AMAZON') ? ['Sales of Amazon ads still come in for some days'] : []), ...(s.channels.some((x) => x.channel === 'EBAY') ? ['eBay fees can move for 72 hours'] : [])]
  return [c ? `Changes are against the ${many(c.days, 'day')} before, ${long(c.previousFrom)} to ${long(c.previousTo)}` : null, read.length ? read.join(', ') : null, late.length ? late.join('. ') : null].filter(Boolean).join('. ') + '.'
}

// ── the flags: who changed something, and when ──
export interface Mark { i: number; tone: 'you' | 'nexus'; says: string }
const DID: Readonly<Record<string, string>> = { dailyBudget: 'Budget', status: 'On or paused', name: 'New name', rate: 'Rates', listings: 'Listings in or out', new: 'New campaign' }, STATE: Readonly<Record<string, string>> = { ENABLED: 'on', PAUSED: 'paused', ARCHIVED: 'archived' }, MOST_FLAGS = 10
/** A flag for each day somebody changed something. When nearly every day has one, only the days on which a person did something keep it. */
export function marksOf(flags: readonly AdsOverviewFlag[], rows: readonly Row[]): Mark[] {
  const at = new Map(rows.map((r, i) => [r.date, i])), here = flags.filter((f) => at.has(f.date)), shown = here.length > MOST_FLAGS && here.some((f) => f.byPerson) ? here.filter((f) => f.byPerson) : here
  const value = (field: string, v: string | null, currency: string | null) => (v == null ? null : field === 'dailyBudget' && Number.isFinite(Number(v)) ? euro0(Math.round(Number(v) * 100), currency) : STATE[v] ?? v)
  return shown.map((f) => {
    const i = at.get(f.date)!, did = f.first.map((x) => { const a = value(x.field, x.before, x.currency), b = value(x.field, x.after, x.currency); return `${DID[x.field] ?? 'A change'}${a && b ? ` ${a} → ${b}` : b ? ` ${b}` : ''}${x.name ? `, ${x.name}` : ''}` })
    return { i, tone: f.byPerson ? 'you' : 'nexus', says: `${String(rows[i]!.day)}, ${many(f.n, 'change')}${f.byPerson && f.byPerson < f.n ? `, ${f.byPerson} by a person` : f.byPerson ? ' by a person' : ' by Nexus'}: ${did.join('; ')}${f.n > did.length ? '; and more' : ''}` }
  })
}
