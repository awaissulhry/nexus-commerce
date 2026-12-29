/**
 * The numbers above the list: the tiles, the days of the graph and the table "Where the money goes". Pure
 * (`overview.vitest.test.ts`). The sum rules are the ones of @nexus/shared/ads-places: cost, clicks, views and orders add up
 * over channels, sales and ACoS stand per channel, and money of two currencies is never one number.
 */
import type { AdsPlace, AdsPlacesDay, AdsPlacesSummary, AdsSalesRule } from '@nexus/shared/ads-places'
import { channelLabel } from '@nexus/shared/channel-label'
import { NEEDS_MONEY } from '../../_shared/whole'
import { DASH, count, dayWords, money, percent, whenWords } from './format'

export const RULE_WORDS: Record<AdsSalesRule, string> = {
  amazon_7_days_after_click: '7 days after a click', ebay_30_days_after_any_click: '30 days after any click', google_account_rules: 'counted by the rules of the Google account', meta_ad_set_rules: 'counted by the rules of each ad set',
}
/** The currency most of the ads are paid in: the one the graph and the small lines draw. */
export const mainCurrency = (s: AdsPlacesSummary | null): string => s?.total.numbers.cost?.[0]?.currency ?? 'EUR'
/** The server takes an amount out for a person who may not see it, or the whole list of them: then nothing is drawn of it, and nothing that is worked out from it. */
export const seesCost = (n: { cost?: ReadonlyArray<{ spendCents?: number }> }): boolean => !!n.cost && n.cost.every((c) => c.spendCents !== undefined)
export const seesSpend = (s: AdsPlacesSummary | null): boolean => !s || (seesCost(s.total.numbers) && s.channels.every((c) => c.sales.every((x) => x.salesCents !== undefined)))
const seesShop = (s: AdsPlacesSummary | null): boolean => !s?.shop.sums.some((x) => x.grossRevenueCents === undefined)
const list = (xs: string[]) => (xs.length < 2 ? xs[0] ?? '' : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

// ── the numbers of a day ────────────────────────────────────────────────────────────────────────────────────────────

/** `sales:EBAY`, `acos:AMAZON`, or a plain number of all places together. */
export type MetricKey = string
export interface Metric { key: MetricKey; label: string; show: (v: number) => string; /** The window's number is made from sums, not from the middle of its days. */ of: (days: readonly AdsPlacesDay[]) => number | null }

const sum = (xs: Array<number | null | undefined>): number | null => { let n = 0, any = false; for (const x of xs) if (x != null) { n += x; any = true } return any ? n : null }
const share = (a: number | null, b: number | null, by = 100): number | null => (a == null || !b ? null : (a / b) * by)

export function metricsOf(s: AdsPlacesSummary | null): Metric[] {
  const cur = mainCurrency(s), one = (s?.channels.length ?? 0) <= 1
  const cost = (ds: readonly AdsPlacesDay[]) => sum(ds.map((d) => d.numbers.cost?.find((c) => c.currency === cur)?.spendCents ?? (d.numbers.clicks == null ? null : 0)))
  const n = (k: 'clicks' | 'views' | 'orders') => (ds: readonly AdsPlacesDay[]) => sum(ds.map((d) => d.numbers[k]))
  const shop = (ds: readonly AdsPlacesDay[]) => sum(ds.map((d) => d.shop?.find((x) => x.currency === cur)?.grossRevenueCents))
  // Out of all shop sales: only the days whose shop sales are known count, on both sides.
  const known = (ds: readonly AdsPlacesDay[]) => ds.filter((d) => d.shop?.some((x) => x.currency === cur))
  const m = (v: number) => money(v, cur, true)
  const spend = seesSpend(s), sold = seesShop(s)
  const channels = (spend ? s?.channels ?? [] : []).flatMap((c): Metric[] => {
    const sales = (ds: readonly AdsPlacesDay[]) => sum(ds.map((d) => d.sales.find((x) => x.channel === c.channel && x.currency === cur)?.salesCents))
    const spent = (ds: readonly AdsPlacesDay[]) => sum(ds.map((d) => { const x = d.sales.find((y) => y.channel === c.channel && y.currency === cur); return x?.acos == null ? null : (x.acos * (x.salesCents ?? 0)) / 100 }))
    return [
      { key: `sales:${c.channel}`, label: one ? 'Sales from ads' : `Sales on ${c.label}`, show: m, of: sales },
      // One channel: its whole cost out of its sales. Several: from the days that say an ACoS.
      { key: `acos:${c.channel}`, label: one ? 'ACoS' : `ACoS on ${c.label}`, show: (v) => percent(v), of: (ds) => share(one ? cost(ds) : spent(ds), sales(ds)) },
    ]
  })
  return [
    ...(spend ? [{ key: 'spend', label: 'Spend', show: m, of: cost }] : []), ...channels,
    ...(s?.shop.sums.length && sold && spend ? [{ key: 'tacos', label: 'Ads cost of all sales', show: (v: number) => percent(v), of: (ds: readonly AdsPlacesDay[]) => share(cost(known(ds)), shop(ds)) }] : []), ...(s?.shop.sums.length && sold ? [{ key: 'shop', label: 'All shop sales', show: m, of: shop }] : []),
    { key: 'orders', label: 'Orders', show: (v) => count(v), of: n('orders') }, { key: 'clicks', label: 'Clicks', show: (v) => count(v), of: n('clicks') }, { key: 'views', label: 'Views', show: (v) => count(v), of: n('views') },
    ...(spend ? [{ key: 'cpc', label: 'Price of a click', show: (v: number) => money(v, cur), of: (ds: readonly AdsPlacesDay[]) => share(cost(ds), n('clicks')(ds), 1) }] : []), { key: 'cvr', label: 'Orders of 100 clicks', show: (v) => percent(v, 1), of: (ds) => share(n('orders')(ds), n('clicks')(ds)) },
    { key: 'ctr', label: 'Clicks of 100 views', show: (v) => percent(v, 2), of: (ds) => share(n('clicks')(ds), n('views')(ds)) },
  ]
}
/** What somebody plotted in the old graph, in today's names. `sales` and `acos` were Amazon's. */
export function metricsFromOld(raw: unknown): MetricKey[] {
  const names: Record<string, string> = { spend: 'spend', sales: 'sales:AMAZON', acos: 'acos:AMAZON', cpc: 'cpc', cvr: 'cvr', ctr: 'ctr', clicks: 'clicks', impressions: 'views', ppcOrders: 'orders', totalSales: 'shop', tacos: 'tacos' }
  return Array.isArray(raw) ? raw.flatMap((k) => (typeof k === 'string' && names[k] ? [names[k]!] : [])).slice(0, 6) : []
}
/** One row for each day, every number on it. `middle`: the mean of the 7 days that end there. */
/** The two lines of the graph: the chosen ones, else the cost and the first channel's sales. */
export function twoLines(metrics: readonly Metric[], chosen: readonly MetricKey[]): [Metric, Metric] {
  const find = (k: MetricKey | undefined) => metrics.find((m) => m.key === k)
  const a = find(chosen[0]) ?? metrics[0]!
  return [a, find(chosen[1]) ?? metrics.find((m) => m.key.startsWith('sales:') && m !== a) ?? metrics[1] ?? a]
}
/** Money is kept in cents; an axis says euros. */
export const perUnit = (key: MetricKey): number => (/^(spend|sales:|shop|cpc)/.test(key) ? 100 : 1)
export function graphRows(days: readonly AdsPlacesDay[], metrics: readonly Metric[], middle: boolean): Array<Record<string, string | number | null>> {
  return days.map((d, i) => {
    const from = middle ? days.slice(Math.max(0, i - 6), i + 1) : [d]
    return Object.fromEntries([['day', dayWords(d.date)], ['date', d.date], ...metrics.map((m) => { const v = m.of(from); return [m.key, v == null ? null : middle && /^(spend|sales|orders|clicks|views|shop)/.test(m.key) ? v / from.length : v] })]) as Record<string, string | number | null>
  })
}

// ── the tiles ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Tile { key: MetricKey; label: string; value: string; hint: string; /** Against the days before; null = nothing to compare. */ change: { by: number; unit: '%' | 'pts'; good: boolean | null } | null; values: number[]; accent?: string; /** The graph can draw it. */ graph: boolean }
const ACCENT = (i: number) => `var(--nds-viz-cat-${i})`

/** What the tiles say for this choice of places. One channel: its own five numbers. Several: the sum that may be made, and each channel's sales. */
export const tilesOf = (s: AdsPlacesSummary): Tile[] => { const drawn = new Set(metricsOf(s).map((m) => m.key)); return tiles(s).map((t) => (t.graph && !drawn.has(t.key) ? { ...t, graph: false } : t)) }
function tiles(s: AdsPlacesSummary): Tile[] {
  const metrics = metricsOf(s), at = (k: string) => metrics.find((m) => m.key === k)
  const values = (k: string) => { const m = at(k); return m ? s.days.flatMap((d) => m.of([d]) ?? []) : [] } // a day nobody read is left out, never drawn as 0
  const cur = mainCurrency(s), see = seesSpend(s), costs = see ? s.total.numbers.cost! : [], cmp = s.total.compare
  const costWords = (cost: typeof costs) => (cost.length ? cost.map((c) => money(c.spendCents, c.currency, true)).join(' + ') : DASH)
  const pct = (by: number | null | undefined, good: boolean | null): Tile['change'] => (by == null ? null : { by, unit: '%', good })
  const one = s.channels.length === 1 ? s.channels[0]! : null
  const partly = s.total.read.days < s.total.read.of && s.total.read.of > 0 ? `. ${s.total.read.days} of ${s.total.read.of} days read` : ''
  const spend: Tile = {
    key: 'spend', label: one?.channel === 'EBAY' ? 'Ad fees' : 'Spend', value: costWords(costs), change: pct(cmp?.cost?.find((c) => c.currency === cur)?.spendChangePct, null), values: values('spend'), accent: ACCENT(1), graph: true,
    hint: (!see ? NEEDS_MONEY : one ? `${one.label}, ${s.window.days} days` : s.channels.slice(0, 3).map((c) => `${c.label} ${costWords(c.numbers.cost ?? [])}`).join(' · ')) + partly,
  }
  const orders: Tile = {
    key: 'orders', label: 'Orders', value: count(s.total.numbers.orders == null ? null : Math.round(s.total.numbers.orders)), change: pct(cmp?.orders?.pct, (cmp?.orders?.pct ?? 0) >= 0), values: values('orders'), accent: ACCENT(5), graph: true,
    hint: s.total.numbers.clicks ? `${percent(((s.total.numbers.orders ?? 0) / s.total.numbers.clicks) * 100, 1)} of the clicks` : 'No clicks',
  }
  const sales = s.channels.slice(0, 3).map((c, i): Tile => {
    const main = c.sales.find((x) => x.currency === cur) ?? c.sales[0]
    return {
      key: `sales:${c.channel}`, label: one ? 'Sales from ads' : `Sales on ${c.label}`, value: see && c.sales.length ? c.sales.map((x) => money(x.salesCents, x.currency, true)).join(' + ') : DASH, change: pct(main?.salesChangePct, (main?.salesChangePct ?? 0) >= 0),
      values: values(`sales:${c.channel}`), accent: ACCENT(i + 2), graph: true, hint: !see ? NEEDS_MONEY : one ? RULE_WORDS[c.salesRule] : `${main?.acos == null ? 'No sale' : `ACoS ${percent(main.acos)}`}, ${RULE_WORDS[c.salesRule]}`,
    }
  })
  if (one) {
    const x = one.sales.find((y) => y.currency === cur) ?? one.sales[0], clicks = s.total.numbers.clicks, was = one.compare
    const beforeCents = x && was?.cost?.find((c) => c.currency === x.currency)?.previousSpendCents, before = x?.previousSalesCents && beforeCents != null ? (beforeCents / x.previousSalesCents) * 100 : null
    const cost = costs.find((c) => c.currency === cur)?.spendCents, cpc = clicks && cost != null ? cost / clicks : null
    return [spend, ...sales, {
      key: `acos:${one.channel}`, label: 'ACoS', value: percent(x?.acos), change: before == null || x?.acos == null ? null : { by: x.acos - before, unit: 'pts', good: x.acos <= before }, values: values(`acos:${one.channel}`), accent: ACCENT(3), graph: true, hint: see ? 'Ads cost out of 100 of sales' : NEEDS_MONEY,
    }, orders, { key: 'cpc', label: 'Price of a click', value: cpc == null ? DASH : money(Math.round(cpc), cur), change: null, values: values('cpc'), accent: ACCENT(6), graph: true, hint: see ? `${count(clicks)} clicks` : NEEDS_MONEY }]
  }
  const shop = s.shop.sums.find((x) => x.currency === cur) ?? s.shop.sums[0], was = s.shop.compare?.sums.find((x) => x.currency === shop?.currency), left = s.shop.leftOut.filter((l) => l.why === 'no_own_shop').length
  const tacos: Tile[] = shop ? [{
    key: 'tacos', label: 'Ads cost of all sales', value: percent(shop.tacos, 1), change: was?.tacos != null && was.previousTacos != null ? { by: was.tacos - was.previousTacos, unit: 'pts', good: was.tacos <= was.previousTacos } : null, values: values('tacos'), accent: ACCENT(4), graph: true,
    hint: shop.grossRevenueCents == null ? 'You need the permission to see the sales of the shop' : `of ${money(shop.grossRevenueCents, shop.currency, true)} shop sales${left ? ` on ${list([...new Set(s.shop.places.map((p) => channelLabel(p.split('-')[0]!.toUpperCase())))])}` : ''}`,
  }] : []
  const profit = (s.shop.profit?.sums ?? []).filter((p) => p.profitAfterAdsCents != null)
  const last: Tile = profit.length ? {
    key: 'profit', label: 'Profit after ads', value: profit.map((p) => money(p.profitAfterAdsCents, p.currency, true)).join(' + '), change: null, values: [], accent: 'var(--nds-success)', graph: false,
    hint: `After product cost and fees${s.shop.profit?.notTakenOff.length ? `, not ${s.shop.profit.notTakenOff.map((x) => (x === 'vat' ? 'VAT' : x)).join(' and ')}` : ''}${s.shop.profit?.leftOut.length ? '. Not every place' : ''}`,
  } : orders
  return [spend, ...sales, ...tacos, last]
}

// ── where the money goes ────────────────────────────────────────────────────────────────────────────────────────────

export type MoneyMetric = 'spend' | 'sales' | 'orders' | 'acos'
export const NO_MARKET = ''
export interface MoneyCell { place: AdsPlace; words: string; under: string; /** 0 to 1: how strong the cell is painted. */ weight: number; on: boolean }
export interface MoneyTable { channels: string[]; rows: Array<{ market: string; cells: Array<MoneyCell | null>; total: string }>; hidden: number; chosen: { byChannel: Array<{ words: string; under: string | null }>; total: string } }

const biggest = (p: AdsPlace) => p.numbers.clicks ?? 0
const costOfPlaces = (ps: readonly AdsPlace[]) => { if (!ps.every((p) => seesCost(p.numbers))) return []; const by = new Map<string, number>(); for (const p of ps) for (const c of p.numbers.cost ?? []) by.set(c.currency, (by.get(c.currency) ?? 0) + (c.spendCents ?? 0)); return [...by].sort((a, b) => b[1] - a[1]) }
const moneySum = (ps: readonly AdsPlace[]) => { const xs = costOfPlaces(ps); return xs.length ? xs.map(([c, n]) => money(n, c, true)).join(' + ') : DASH }
const ordersSum = (ps: readonly AdsPlace[]) => count(sum(ps.map((p) => (p.numbers.orders == null ? null : Math.round(p.numbers.orders)))))

/** Markets under each other, channels side by side. `near`: how many markets stand there before "Show more". */
export function moneyTable(places: readonly AdsPlace[], chosen: ReadonlySet<string>, metric: MoneyMetric, near: number): MoneyTable {
  const withAds = places.filter((p) => p.hasAds)
  const channels = [...new Set(withAds.map((p) => p.channel))]
  const size = (m: string) => withAds.filter((p) => (p.market ?? NO_MARKET) === m).reduce((a, p) => a + biggest(p), 0)
  const markets = [...new Set(withAds.map((p) => p.market ?? NO_MARKET))].sort((a, b) => Number(a === NO_MARKET) - Number(b === NO_MARKET) || size(b) - size(a))
  const on = withAds.filter((p) => chosen.has(p.id)), oneMoney = costOfPlaces(withAds).length <= 1
  const spent = (p: AdsPlace) => p.numbers.cost?.[0]?.spendCents ?? 0
  const raw = (p: AdsPlace) => (metric === 'spend' ? (oneMoney ? spent(p) : biggest(p)) : metric === 'sales' ? p.sales[0]?.salesCents ?? 0 : metric === 'orders' ? p.numbers.orders ?? 0 : 0)
  const max = Math.max(1, ...withAds.map(raw)), all = on.reduce((a, p) => a + spent(p), 0)
  const words = (p: AdsPlace): string => (p.numbers.clicks == null ? 'Not read' : metric === 'spend' ? moneySum([p]) : metric === 'sales' ? (p.sales.length && p.sales.every((x) => x.salesCents !== undefined) ? p.sales.map((x) => money(x.salesCents, x.currency, true)).join(' + ') : DASH) : metric === 'orders' ? ordersSum([p]) : percent(p.sales[0]?.acos))
  const under = (p: AdsPlace, isOn: boolean): string => (!isOn ? 'off' : p.numbers.clicks == null ? '' : metric === 'spend' ? (oneMoney ? (all ? `${percent((spent(p) / all) * 100, 0)} of it` : '') : `${count(p.numbers.clicks)} clicks`) : metric === 'acos' ? (p.sales[0] && p.sales[0].acos === undefined ? '' : p.sales[0]?.salesCents ? `of ${money(p.sales[0].salesCents, p.sales[0].currency, true)} sales` : 'no sale') : seesCost(p.numbers) ? `for ${moneySum([p])}` : `${count(p.numbers.clicks)} clicks`)
  const adds = metric === 'spend' || metric === 'orders', add = metric === 'orders' ? ordersSum : moneySum
  return {
    channels, hidden: Math.max(0, markets.length - near),
    rows: markets.slice(0, near).map((market) => {
      const mine = withAds.filter((p) => (p.market ?? NO_MARKET) === market)
      return { market, cells: channels.map((c) => { const p = mine.find((x) => x.channel === c); return p ? { place: p, words: words(p), under: under(p, chosen.has(p.id)), weight: metric === 'acos' ? 0 : raw(p) / max, on: chosen.has(p.id) } : null }), total: adds ? add(mine) : DASH }
    }),
    chosen: {
      byChannel: channels.map((c) => {
        const mine = on.filter((p) => p.channel === c)
        if (!mine.length) return { words: DASH, under: null }
        if (adds) return { words: add(mine), under: null }
        if (!mine.every((p) => seesCost(p.numbers))) return { words: DASH, under: null }
        const by = new Map<string, { sales: number; spent: number }>()
        for (const p of mine) for (const x of p.sales) { const a = by.get(x.currency) ?? { sales: 0, spent: 0 }; by.set(x.currency, { sales: a.sales + (x.salesCents ?? 0), spent: a.spent + (p.numbers.cost?.find((y) => y.currency === x.currency)?.spendCents ?? 0) }) }
        const xs = [...by]
        return { words: xs.length ? xs.map(([cur, v]) => (metric === 'sales' ? money(v.sales, cur, true) : percent(v.sales ? (v.spent / v.sales) * 100 : null))).join(' + ') : DASH, under: null }
      }),
      total: adds ? add(on) : DASH,
    },
  }
}

/** The days for the bars beside the table: one column, or one part for each channel or market. More than 6 parts: the 5 largest and the rest. */
export function splitDays(s: AdsPlacesSummary): { rows: Array<Record<string, string | number>>; parts: Array<{ key: string; label: string }> } {
  const cur = mainCurrency(s), cost = (n: { cost?: Array<{ currency: string; spendCents?: number }> } | undefined) => (n?.cost?.find((c) => c.currency === cur)?.spendCents ?? 0) / 100
  // A day nobody read has no bar and ends the line: a 0 there would say that nothing was sold.
  const read = (d: AdsPlacesDay) => d.numbers.clicks != null || !!d.numbers.cost?.length
  const many = s.parts.length > 6, top = many ? s.parts.slice(0, 5) : s.parts, rest = many ? s.parts.slice(5) : []
  const id = (k: string) => `spend_${k}`
  return {
    parts: [...top.map((p) => ({ key: id(p.key), label: p.label })), ...(many ? [{ key: id('rest'), label: `${rest.length} more` }] : [])],
    rows: s.days.map((d) => (!read(d) ? { day: dayWords(d.date) } : { day: dayWords(d.date), spend: cost(d.numbers), ...(d.numbers.orders == null ? {} : { orders: d.numbers.orders }), ...Object.fromEntries(top.map((p) => [id(p.key), cost(d.parts[p.key])])), ...(many ? { [id('rest')]: rest.reduce((a, p) => a + cost(d.parts[p.key]), 0) } : {}) })),
  }
}

/** An axis has room for five digits: money over that is drawn in thousands, and the label says so. */
export function moneyOnAxis<R extends Record<string, string | number>>(rows: readonly R[]): { rows: R[]; per: number } {
  const per = rows.some((r) => Number(r.spend ?? 0) >= 100_000) ? 1000 : 1
  return { per, rows: per === 1 ? [...rows] : rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k.startsWith('spend') ? Number(v) / per : v])) as R) }
}

// ── how old the numbers are ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * "The numbers run through 23 Dec, last read today 07:41." Places that differ are each named: a market that is late must not
 * hide behind the newest one. Nothing read is said, never shown as a time.
 */
export function ageWords(places: readonly Pick<AdsPlace, 'name' | 'hasAds' | 'readThrough' | 'lastReadAt'>[], now = new Date()): string {
  const mine = places.filter((p) => p.hasAds)
  if (!mine.length) return ''
  const by = new Map<string, string[]>()
  for (const p of mine) { const day = p.readThrough ?? ''; by.set(day, [...(by.get(day) ?? []), p.name]) }
  const days = [...by.keys()].filter(Boolean).sort().reverse(), none = by.get('') ?? []
  if (!days.length) return 'No numbers came in yet.'
  const newest = mine.map((p) => p.lastReadAt).filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b)).pop()
  const late = days.slice(1).map((d) => `${list(by.get(d)!)} only through ${dayWords(d)}`)
  return `The numbers run through ${dayWords(days[0]!)}${late.length ? `; ${late.join('; ')}` : ''}${none.length ? `; not read yet: ${list(none)}` : ''}${newest ? `. Last read ${whenWords(newest, now)}` : ''}.`
}
