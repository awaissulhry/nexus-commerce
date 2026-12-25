/**
 * Outbound › Analytics (plan U13; board O29Analytics) — the words and the maths of the page, framework-free: the tests
 * import it in Node. Every number comes from GET /api/fulfillment/outbound/analytics?days= (fulfillment.routes.ts,
 * "O.31: Outbound analytics"); nothing here invents one.
 *
 *   windows       7 · 30 · 90 days (the switch), `?days=` in the address, 30 when it says nothing we know
 *   tiles         Shipped · Median time to ship (p95 · p99) · Late rate · Average label cost (estimated) · Shipments with a cost
 *   trend         the "Shipments per day" bars: height, words per day, the card's sub line and the window's dates
 *   cost insight  the server's cost check (`insights[]`, kind 'cost') in the board's words, with the carriers' own averages
 *   tables        Label cost by source (with the coverage) · Carriers · On time by channel / by market · Packed by
 */
import { HIDDEN_WHY, HIDDEN_WORD, isHidden, shownOr } from '../../../../_shared/hidden/hiddenMoney'
import { centsWords } from '../../../_lib/money'

export const ANALYTICS_API = '/api/fulfillment/outbound/analytics'

// ── The server's answer (only the fields this page reads) ────────────────────────────────────────────────────────────

export interface AnalyticsCarrier {
  carrierCode: string
  count: number
  costCount: number
  totalCostCents: number
  avgCostCents: number | null
  lateCount: number
  /** Shipped by the ship-by; with lateCount, the shipments that have one. */
  onTimeCount: number
  /** late ÷ (late + on time): only the carrier’s shipments that have a ship-by; null when none has one. */
  lateRate: number | null
  estimated: boolean
}

export interface AnalyticsInsight {
  kind: 'cost' | 'reliability'
  severity: 'info' | 'warning'
  message: string
  carrierCode?: string
  savingsCentsPerMonth?: number
}

/** The cost totals by where the cost came from (`Shipment.costSource`; null is "UNKNOWN"), shipments with a cost only. */
export interface AnalyticsCostSource {
  source: string
  count: number
  totalCostCents: number
  estimated: boolean
}

/** On time per order channel: `lateRate` = late ÷ the shipments whose order has a ship-by (null when none has one). */
export interface AnalyticsChannelSla {
  channel: string
  count: number
  lateCount: number
  onTimeCount: number
  lateRate: number | null
  /** The average purchase → shipped, over the shipments whose order has a purchase date. */
  avgTimeToShipHours: number | null
}

/** On time per order channel and marketplace (`marketplace` null: the order names none). */
export interface AnalyticsMarketSla {
  channel: string
  marketplace: string | null
  count: number
  lateCount: number
  onTimeCount: number
  lateRate: number | null
}

/**
 * Who packed (else picked) the shipped parcels. The server never sends an e-mail or anything made from one:
 * `operator` = the user id, the plain free text as saved, or a per-answer key (`hidden-1` …) for e-mail-shaped free text.
 */
export interface AnalyticsPacker {
  operator: string
  /** The user's name; null when none (or blank, or e-mail-shaped). */
  displayName: string | null
  /** `operator` names a user. */
  known: boolean
  /** `operator` stands for e-mail-shaped free text the server hid. */
  hidden: boolean
  count: number
  /** The median shipment created → packed, in minutes, over `samples` parcels (over 7 days left out). */
  medianCycleMinutes: number | null
  samples: number
}

export interface AnalyticsAnswer {
  windowDays: number
  totals: { shipped: number; totalCostCents: number; avgCostCents: number | null }
  cost: {
    bySource: AnalyticsCostSource[]
    estimatedCostCents: number
    estimated: boolean
    coverage: { withCost: number; total: number }
  }
  timeToShipHours: { median: number | null; p95: number | null; p99: number | null; count: number }
  sla: { onTime: number; late: number; lateRate: number | null }
  byCarrier: AnalyticsCarrier[]
  byChannelSLA: AnalyticsChannelSla[]
  byMarketplaceSLA: AnalyticsMarketSla[]
  byPicker: AnalyticsPacker[]
  /** One point per ROME day of the window, oldest first (Outbound visual pass B2; Σ over the trend = the totals). */
  trend: TrendPoint[]
  /** The time-to-ship spread: < 12 h · 12–24 · 24–48 · 48–72 · ≥ 72 h (Σ count = timeToShipHours.count). */
  timeToShipBuckets?: Array<{ key: string; fromHours: number; toHours: number | null; count: number }>
  /** The window before (the same number of Rome days, ending where this one starts); absent from an older API. */
  previous?: {
    days: number
    shipped: number
    late: number
    onTime: number
    totalCostCents: number
    costCount: number
    medianTimeToShipHours: number | null
  }
  trendZone?: string
  insights: AnalyticsInsight[]
}

export interface TrendPoint {
  /** The Rome date, YYYY-MM-DD. */
  date: string
  ships: number
  late?: number
  onTime?: number
  costCents?: number
  costCount?: number
  medianHours?: number | null
}

// ── The window ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const ANALYTICS_WINDOWS = [7, 30, 90] as const
export type AnalyticsDays = (typeof ANALYTICS_WINDOWS)[number]
export const DEFAULT_DAYS: AnalyticsDays = 30

/** `?days=` → 7, 30 or 90; anything else (missing, 14, "abc") → 30. */
export function parseDays(value: string | null | undefined): AnalyticsDays {
  const n = Number(value)
  return (ANALYTICS_WINDOWS as readonly number[]).includes(n) ? (n as AnalyticsDays) : DEFAULT_DAYS
}

/** The switch's options: "7 days" · "30 days" · "90 days". */
export function windowOptions(): { value: string; label: string }[] {
  return ANALYTICS_WINDOWS.map((n) => ({ value: String(n), label: `${n} days` }))
}

/** The page's own query for a window: none for the default (30), `?days=7` otherwise. */
export function daysQuery(days: AnalyticsDays): string {
  return days === DEFAULT_DAYS ? '' : `?days=${days}`
}

/** The read's address for a window. */
export function analyticsUrl(days: number): string {
  return `${ANALYTICS_API}?days=${days}`
}

// ── Words for numbers ────────────────────────────────────────────────────────────────────────────────────────────────

/** 18.6 → "18.6 h"; 48 or more → days ("2.1 d"); unknown → "—". */
export function hoursWords(hours: number | null | undefined): string {
  if (hours == null || !Number.isFinite(hours)) return '—'
  return hours < 48 ? `${hours.toFixed(1)} h` : `${(hours / 24).toFixed(1)} d`
}

/** 17 of 412 → "4.1%"; nothing to divide by → "—". */
export function percentWords(part: number, whole: number): string {
  return whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '—'
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The server's Rome day "2026-11-10" → "Tue 10 Nov"; with the year → "Tue 10 Nov 2026" (date arithmetic only). */
export function dayWords(date: string, withYear = false): string {
  const d = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return date
  const words = `${WEEKDAY[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}`
  return withYear ? `${words} ${d.getUTCFullYear()}` : words
}

/**
 * The window as the server counts it (visual pass B2): whole Rome days, the first to today — "Tue 10 Nov – Wed 9 Dec 2026 ·
 * Rome days · shipped shipments only", from the trend's own first and last day.
 */
export function windowWords(a: Pick<AnalyticsAnswer, 'trend'>): string {
  const n = a.trend.length
  if (n === 0) return 'Rome days · shipped shipments only'
  return `${dayWords(a.trend[0].date)} – ${dayWords(a.trend[n - 1].date, true)} · Rome days · shipped shipments only`
}

// ── Tiles ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A late rate above this shows the danger dot on its tile (the board's 4 %). */
export const LATE_HOT = 0.04

export interface TileView {
  label: string
  value: string
  hint: string
  /** The danger dot before the label. */
  hot: boolean
  /** The "estimated" tag after the label. */
  estimated: boolean
  /** The change against the window before ("+6%", "+0.6 pt", "same as before"); null when not read. */
  delta: { value: string; tone: 'positive' | 'negative' | 'neutral' } | null
  /** The readings per day behind the number (a sparkline); null = none. */
  trend: { values: Array<number | null>; label: string; format: (n: number) => string } | null
}

export const ESTIMATED_TIP = 'Part of this is the Sendcloud method price, not a carrier bill'

/** The window before, as the server counts it (`previous`, the same rules as the totals); null when the answer has none. */
export interface PreviousTotals { days: number; shipped: number; late: number; onTime: number; costCents: number; costCount: number; medianHours: number | null }

export function previousTotals(a: AnalyticsAnswer): PreviousTotals | null {
  const p = a.previous
  if (!p) return null
  return { days: p.days, shipped: p.shipped, late: p.late, onTime: p.onTime, costCents: p.totalCostCents, costCount: p.costCount, medianHours: p.medianTimeToShipHours }
}

/** What labels cost is kept back for a person without the right: then no number, no share and no "no cost". */
export const labelCostsHidden = (a: Pick<AnalyticsAnswer, 'totals'>): boolean => isHidden(a.totals.totalCostCents as number | undefined)
const labelCost = (cents: number | null | undefined): string => shownOr(cents, (c) => centsWords(c))

const SAME = { value: 'same as before', tone: 'neutral' as const }
const signed = (n: number, words: string) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${words}`
/** A change in words with its tone: `upIsGood` says which way is good news. */
function deltaOf(diff: number, words: string, upIsGood: boolean, same: boolean): TileView['delta'] {
  if (same) return SAME
  const good = upIsGood ? diff > 0 : diff < 0
  return { value: signed(diff, words), tone: good ? 'positive' : 'negative' }
}

/** The tiles' deltas against the window before (null each when the window before was not read or is empty). */
export function tileDeltas(a: AnalyticsAnswer, prev: PreviousTotals | null): { shipped: TileView['delta']; median: TileView['delta']; late: TileView['delta']; cost: TileView['delta'] } {
  if (!prev) return { shipped: null, median: null, late: null, cost: null }
  const shipped = prev.shipped > 0
    ? (() => { const pct = Math.round(((a.totals.shipped - prev.shipped) / prev.shipped) * 100); return deltaOf(pct, `${Math.abs(pct)}%`, true, pct === 0) })()
    : null
  const nowSla = a.sla.late + a.sla.onTime
  const prevSla = prev.late + prev.onTime
  const late = nowSla > 0 && prevSla > 0
    ? (() => { const pt = Math.round((a.sla.late / nowSla - prev.late / prevSla) * 1000) / 10; return deltaOf(pt, `${Math.abs(pt).toFixed(1)} pt`, false, pt === 0) })()
    : null
  const cost = a.totals.avgCostCents != null && prev.costCount > 0
    ? (() => { const d = Math.round(a.totals.avgCostCents! - prev.costCents / prev.costCount); return deltaOf(d, centsWords(Math.abs(d)), false, d === 0) })()
    : null
  // The board's "−0.8 h": a shorter median is good news.
  const nowMedian = a.timeToShipHours.median
  const median = nowMedian != null && prev.medianHours != null
    ? (() => { const h = Math.round((nowMedian - prev.medianHours!) * 10) / 10; return deltaOf(h, `${Math.abs(h).toFixed(1)} h`, false, h === 0) })()
    : null
  return { shipped, median, late, cost }
}

/** "vs 10 in the 30 days before" under Shipped: a big % over a nearly empty window says what it compares with. */
export function shippedVsWords(prev: PreviousTotals | null): string {
  return prev ? `vs ${prev.shipped.toLocaleString('en-GB')} in the ${prev.days} days before` : ''
}

/** The five tiles, in the board's order: deltas against the window before, the day readings as a sparkline. */
export function tilesFor(a: AnalyticsAnswer, prev: PreviousTotals | null = null): TileView[] {
  const shipped = a.totals.shipped
  const withSla = a.sla.late + a.sla.onTime
  const t = a.timeToShipHours
  const cover = a.cost.coverage
  const d = tileDeltas(a, prev)
  const days = a.trend
  const rate = (p: TrendPoint) => ((p.late ?? 0) + (p.onTime ?? 0) > 0 ? (p.late ?? 0) / ((p.late ?? 0) + (p.onTime ?? 0)) : null)
  return [
    {
      label: 'Shipped', value: shipped.toLocaleString('en-GB'), hint: shippedVsWords(prev), hot: false, estimated: false, delta: d.shipped,
      trend: { values: days.map((p) => p.ships), label: 'Shipped per day', format: (n) => `${n} shipped` },
    },
    {
      label: 'Median time to ship',
      value: hoursWords(t.median),
      hint: shipped === 0 ? 'Nothing shipped in this window' : t.count > 0 ? '' : 'No shipped order has a purchase date',
      hot: false,
      estimated: false,
      delta: d.median,
      trend: { values: days.map((p) => p.medianHours ?? null), label: 'Median time to ship per day', format: (n) => hoursWords(n) },
    },
    {
      label: 'Late rate',
      // The server's rate: late ÷ the shipments whose order has a ship-by (one with none is neither late nor on time).
      value: percentWords(a.sla.late, withSla),
      hint: withSla > 0 ? '' : 'No shipped order has a ship-by',
      hot: withSla > 0 && a.sla.late / withSla > LATE_HOT,
      estimated: false,
      delta: d.late,
      trend: { values: days.map(rate), label: 'Late rate per day', format: (n) => `${(n * 100).toFixed(1)}%` },
    },
    {
      label: 'Average label cost',
      value: labelCost(a.totals.avgCostCents),
      hint: labelCostsHidden(a) ? HIDDEN_WHY : a.totals.avgCostCents == null ? 'No shipment carries a cost' : '',
      hot: false,
      estimated: a.cost.estimated && !labelCostsHidden(a),
      delta: d.cost,
      trend: { values: days.map((p) => (labelCostsHidden(a) ? null : p.costCount ? (p.costCents ?? 0) / p.costCount : null)), label: 'Average label cost per day', format: (n) => centsWords(Math.round(n)) },
    },
    {
      label: 'Shipments with a cost',
      value: percentWords(cover.withCost, cover.total),
      hint: `${cover.withCost} of ${cover.total} carry a label cost`,
      hot: false,
      estimated: false,
      delta: null,
      trend: null,
    },
  ]
}

// ── Trend ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One day of the DS DayBars: its date, its count, its parts (on time · late · no ship-by) and its words. */
export interface TrendDay {
  id: string
  value: number
  /** "Tue 8 Dec: 21 shipped, 3 late" — the Rome day by its date. */
  label: string
  parts: { onTime: number; late: number; none: number }
}

export interface TrendView {
  days: TrendDay[]
  /** The card's sub line: "On time and late per Rome day · busiest day 21". */
  sub: string
  /** Under the chart: "412 shipped, 23 late in 30 Rome days". */
  foot: string
  /** The chart's accessible name. */
  label: string
  /** The axis' words: the first day and "Today". */
  start: string
  end: string
  /** A day without a ship-by verdict exists: the key names "No ship-by". */
  hasNone: boolean
}

export function trendView(a: AnalyticsAnswer): TrendView {
  const n = a.trend.length
  const days = a.trend.map((d) => {
    const late = d.late ?? 0
    const onTime = d.onTime ?? 0
    return {
      id: d.date,
      value: d.ships,
      label: `${dayWords(d.date)}: ${d.ships} shipped${late ? `, ${late} late` : ''}`,
      parts: { onTime, late, none: Math.max(0, d.ships - late - onTime) },
    }
  })
  const total = a.trend.reduce((sum, d) => sum + Math.max(0, d.ships), 0)
  const late = a.trend.reduce((sum, d) => sum + (d.late ?? 0), 0)
  const busiest = Math.max(0, ...a.trend.map((d) => d.ships))
  const sub = `On time and late per Rome day · busiest day ${busiest}`
  const foot = `${total.toLocaleString('en-GB')} shipped, ${late.toLocaleString('en-GB')} late in ${n} Rome days`
  return {
    days,
    sub,
    foot,
    label: `Shipments per day, ${foot}`,
    start: n > 0 ? dayWords(a.trend[0].date) : '',
    end: n > 0 ? 'Today' : '',
    hasNone: days.some((d) => d.parts.none > 0),
  }
}

/** A pressed day, the one line under the chart (board O29): "Tue 8 Dec: 21 shipped, 3 late · press again to clear". */
export function pickedWords(p: TrendPoint): string {
  return `${dayWords(p.date)}: ${p.ships} shipped, ${p.late ?? 0} late · press again to clear`
}

/** "Open this day in Shipments": the Delivered tab (board O29 → O19d) of the parcels shipped that Rome day; the other
 *  tabs' counts under the same filter show where the rest of that day's parcels are. */
export function dayShipmentsQuery(date: string): Record<string, string> {
  return { tab: 'delivered', shippedFrom: date, shippedTo: date }
}

// ── Time to ship: the spread ─────────────────────────────────────────────────────────────────────────────────────────

const BUCKET_WORDS: Record<string, string> = { LT_12H: 'Under 12 h', H12_24: '12–24 h', H24_48: '24–48 h', H48_72: '48–72 h', GT_72H: 'Over 72 h' }

export interface BucketRow { id: string; label: string; sub: string; value: number; valueText?: string; tone: 'cat-1' | 'warning' | 'danger' }

/**
 * The buckets as bars: 48 h or more in warning, 72 h or more in danger; the share of the shipments in the sub line
 * (phone, board O29AnalyticsPhone: no sub line, the value reads "15 · 13.5%").
 */
export function bucketRows(a: AnalyticsAnswer, phone = false): BucketRow[] {
  const all = a.timeToShipBuckets ?? []
  const total = all.reduce((sum, b) => sum + b.count, 0)
  return all.map((b) => ({
    id: b.key,
    label: BUCKET_WORDS[b.key] ?? (b.toHours == null ? `Over ${b.fromHours} h` : `${b.fromHours}–${b.toHours} h`),
    sub: phone ? '' : `${percentWords(b.count, total)} of shipments`,
    value: b.count,
    ...(phone ? { valueText: `${n(b.count)} · ${percentWords(b.count, total)}` } : {}),
    tone: b.fromHours >= 72 ? 'danger' : b.fromHours >= 48 ? 'warning' : 'cat-1',
  }))
}

/** "Median 18.6 h · p95 41.2 h · p99 2.6 d" under the spread. */
export function spreadWords(a: AnalyticsAnswer): string {
  const t = a.timeToShipHours
  return `Median ${hoursWords(t.median)} · p95 ${hoursWords(t.p95)} · p99 ${hoursWords(t.p99)}`
}

// ── Bar lists: carriers · channels · markets · cost by source ────────────────────────────────────────────────────────

export interface SlaBar { id: string; label: string; sub: string; value: number; valueText: string; parts: { onTime: number; late: number; none: number } }

const slaParts = (count: number, late: number, onTime: number) => ({ onTime, late, none: Math.max(0, count - late - onTime) })
const slaText = (count: number, late: number) => `${n(count)} · ${n(late)} late`

/** Phone (board O29AnalyticsPhone): shorter sub lines ("€8.51 each · estimated"; "17.8% late · 24.8 h"; no % share). */
export function carrierBars(a: AnalyticsAnswer, phone = false): SlaBar[] {
  return busiestFirst(a.byCarrier, (c) => c.count, (c) => c.carrierCode).map((c) => ({
    id: c.carrierCode,
    label: carrierWords(c.carrierCode),
    sub: c.costCount > 0
      ? labelCostsHidden(a) ? 'cost hidden' : `${centsWords(c.avgCostCents)}${phone ? ' each' : ` per shipment · ${centsWords(c.totalCostCents)}`}${c.estimated ? ' · estimated' : ''}`
      : 'No cost stored',
    value: c.count,
    valueText: slaText(c.count, c.lateCount),
    parts: slaParts(c.count, c.lateCount, c.onTimeCount),
  }))
}

export function channelBars(a: AnalyticsAnswer, phone = false): SlaBar[] {
  return busiestFirst(a.byChannelSLA, (c) => c.count, (c) => c.channel).map((c) => ({
    id: c.channel,
    label: channelWords(c.channel),
    sub: `${rateWords(c.lateRate)} late · ${hoursWords(c.avgTimeToShipHours)}${phone ? '' : ' to ship on average'}`,
    value: c.count,
    valueText: slaText(c.count, c.lateCount),
    parts: slaParts(c.count, c.lateCount, c.onTimeCount),
  }))
}

export function marketBars(a: AnalyticsAnswer): SlaBar[] {
  return onTimeView(a).markets.map((m, i) => {
    const raw = a.byMarketplaceSLA.find((x) => `${x.channel}:${x.marketplace ?? '?'}` === m.id) ?? a.byMarketplaceSLA[i]
    return { id: m.id, label: m.name, sub: `${m.rate} late`, value: raw.count, valueText: slaText(raw.count, raw.lateCount), parts: slaParts(raw.count, raw.lateCount, raw.onTimeCount) }
  })
}

export interface CostBar { id: string; label: string; sub: string; value: number; tone: 'cat-1' | 'warning' }

export function costBars(a: AnalyticsAnswer, phone = false): CostBar[] {
  return costView(a).rows.map((r) => {
    const raw = a.cost.bySource.find((x) => x.source === r.id)!
    return { id: r.id, label: r.word, sub: `${r.countWords}${phone ? '' : ` · ${r.share}`}${r.estimated ? ' · estimated' : ''}`, value: labelCostsHidden(a) ? raw.count : raw.totalCostCents, tone: r.estimated ? 'warning' : 'cat-1' }
  })
}

/** The cards' info tips (the old footnotes). */
export const TIPS = {
  timeToShip: 'Time to ship = from the order being placed to the parcel marked shipped, for the shipments whose order has a purchase date.',
  carriers: 'Costs are in EUR (the server converts each label). Per shipment = total cost ÷ the shipments that carry a cost. Late = shipped after the ship-by; a shipment with no ship-by is neither late nor on time.',
  cost: 'Estimated = the Sendcloud method price, not a carrier bill. A carrier bill import would replace it with what was billed (coming later).',
} as const

// ── The cost check (insight) ─────────────────────────────────────────────────────────────────────────────────────────

const CARRIER_WORDS: Record<string, string> = {
  SENDCLOUD: 'Sendcloud',
  AMAZON_BUY_SHIPPING: 'Amazon Buy Shipping',
  MANUAL: 'Manual carrier',
}

/** A carrier code in words ("AMAZON_BUY_SHIPPING" → "Amazon Buy Shipping"); an unknown code stays as it is. */
export function carrierWords(code: string): string {
  return CARRIER_WORDS[code] ?? code
}

export interface CostInsightView {
  /** The server's severity: a warning (a saving of €50 a month or more) draws as one. */
  tone: 'info' | 'warning'
  title: string
  text: string
  note: string
}

/** The server's rule for the cheapest carrier: 5 or more shipments, 5 or more with a cost, the lowest average. */
function cheapestCarrier(carriers: readonly AnalyticsCarrier[]): AnalyticsCarrier | null {
  const able = carriers.filter((c) => c.count >= 5 && c.costCount >= 5 && c.avgCostCents != null)
  if (able.length < 2) return null
  return able.reduce((a, b) => ((a.avgCostCents ?? Infinity) < (b.avgCostCents ?? Infinity) ? a : b))
}

/**
 * The board's "Cost check" banner from the server's biggest cost insight: "Sendcloud costs €0.82 more per shipment than
 * Amazon Buy Shipping on average. Moving its 248 shipments would save about €203 a month at this volume." The saving is
 * the server's; the difference is the two carriers' averages from the same read. No cost insight → null (no banner).
 */
export function costInsight(a: AnalyticsAnswer): CostInsightView | null {
  const best = a.insights
    .filter((i) => i.kind === 'cost' && i.carrierCode && i.savingsCentsPerMonth != null)
    .sort((x, y) => (y.savingsCentsPerMonth ?? 0) - (x.savingsCentsPerMonth ?? 0))[0]
  if (!best) return null
  const dear = a.byCarrier.find((c) => c.carrierCode === best.carrierCode)
  const cheap = cheapestCarrier(a.byCarrier)
  if (!dear || !cheap || dear.avgCostCents == null || cheap.avgCostCents == null || cheap.carrierCode === dear.carrierCode) return null
  const delta = dear.avgCostCents - cheap.avgCostCents
  const text = `${carrierWords(dear.carrierCode)} costs ${centsWords(delta)} more per shipment than ${carrierWords(cheap.carrierCode)} on average. `
    + `Moving its ${dear.count} shipments would save about ${centsWords(best.savingsCentsPerMonth ?? 0, 'EUR', { decimals: 'whole' })} a month at this volume.`
  const caveats: string[] = []
  if (cheap.carrierCode === 'AMAZON_BUY_SHIPPING') caveats.push('Buy Shipping only prints labels for Amazon orders')
  const estimated = [dear, cheap].find((c) => c.estimated)
  if (estimated) caveats.push(`the ${carrierWords(estimated.carrierCode)} side is an estimate`)
  const note = caveats.length > 0 ? `From the server's cost check. ${upperFirst(caveats.join(', and '))}.` : "From the server's cost check."
  return { tone: best.severity === 'warning' ? 'warning' : 'info', title: 'Cost check', text, note }
}

function upperFirst(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// ── Tables: shared words ─────────────────────────────────────────────────────────────────────────────────────────────

/** 0.0412 → "4.1%" (a rate the server worked out); unknown → "—". */
export function rateWords(rate: number | null | undefined): string {
  return rate == null || !Number.isFinite(rate) ? '—' : `${(rate * 100).toFixed(1)}%`
}

/** A late rate above the board's 4 % draws as a danger tag; an unknown rate never does. */
export function lateHot(rate: number | null | undefined): boolean {
  return rate != null && rate > LATE_HOT
}

/** The width of a share bar, 0–100; null when there is nothing to divide by (an empty bar and "—"). */
export function shareBar(part: number, whole: number): number | null {
  return whole > 0 ? Math.max(0, Math.min(100, (part / whole) * 100)) : null
}

/** Busiest first, then by name: the server's own order, kept if it ever sends another. */
export function busiestFirst<T>(rows: readonly T[], count: (row: T) => number, name: (row: T) => string): T[] {
  return [...rows].sort((x, y) => count(y) - count(x) || name(x).localeCompare(name(y)))
}

const n = (value: number) => value.toLocaleString('en-GB')

/** 1 → "1 shipment", 6 → "6 shipments" (the noun's plural with an s). */
export function countNoun(count: number, noun: string): string {
  return `${n(count)} ${noun}${count === 1 ? '' : 's'}`
}

// ── Label cost by source ─────────────────────────────────────────────────────────────────────────────────────────────

/** Where a cost came from (`Shipment.costSource`), in words, with its line under it. */
const SOURCE_WORDS: Record<string, { word: string; hint: string }> = {
  SENDCLOUD_ESTIMATE: { word: 'Sendcloud method price', hint: 'Sendcloud sends no price with the label' },
  BUY_SHIPPING_QUOTE: { word: 'Amazon Buy Shipping quote', hint: 'Quoted by Amazon at label buy' },
  CARRIER_INVOICE: { word: 'Carrier bill', hint: 'Imported from a carrier bill' },
  MANUAL: { word: 'Typed in', hint: 'Entered by hand' },
  UNKNOWN: { word: 'Source not recorded', hint: 'Saved before Nexus stored where a cost came from' },
}

/** A cost source in words; a source Nexus does not know yet keeps its code. */
export function sourceWords(source: string): { word: string; hint: string } {
  return SOURCE_WORDS[source] ?? { word: source, hint: 'Where this cost came from' }
}

export interface CostSourceRow {
  id: string
  word: string
  hint: string
  estimated: boolean
  count: string
  /** "1 shipment" · "6 shipments" (the phone list). */
  countWords: string
  cost: string
  /** "69.1%" of all the cost; "—" with no cost at all. */
  share: string
  bar: number | null
}

export interface CostView {
  rows: CostSourceRow[]
  /** The card's sub line: "€2,512.83 in all · €1,736.00 estimated". */
  sub: string
  /** "367 of 412 shipped shipments carry a cost (89.1%)" — the coverage line, and the phone card's sub line. */
  coverage: string
  coverageBar: number | null
  /** Why some have none, from the carriers' own counts; null when every shipped shipment carries a cost. */
  coverageWhy: string | null
}

/** The "Label cost by source" card: every number is the server's (`cost.bySource`, `cost.coverage`, `byCarrier`). */
export function costView(a: AnalyticsAnswer): CostView {
  const total = a.totals.totalCostCents
  const est = a.cost.estimatedCostCents
  const { withCost, total: shipped } = a.cost.coverage
  const hidden = labelCostsHidden(a)
  const rows = busiestFirst(a.cost.bySource, (s) => (hidden ? s.count : s.totalCostCents), (s) => s.source).map((s) => ({
    id: s.source,
    ...sourceWords(s.source),
    estimated: s.estimated,
    count: n(s.count),
    countWords: countNoun(s.count, 'shipment'),
    cost: labelCost(s.totalCostCents),
    share: hidden ? HIDDEN_WORD : percentWords(s.totalCostCents, total),
    bar: hidden ? null : shareBar(s.totalCostCents, total),
  }))
  const none = Math.max(0, shipped - withCost)
  // Per carrier: its shipments with no stored cost (the server counts every shipment under one carrier).
  const perCarrier = a.byCarrier
    .filter((c) => c.count > c.costCount)
    .map((c) => `${carrierWords(c.carrierCode)} ${n(c.count - c.costCount)}`)
  return {
    rows,
    sub: hidden ? 'What labels cost is hidden for you' : `${centsWords(total)} in all · ${centsWords(est)} estimated`,
    coverage: shipped > 0
      ? `${n(withCost)} of ${countNoun(shipped, 'shipped shipment')} ${withCost === 1 ? 'carries' : 'carry'} a cost (${percentWords(withCost, shipped)})`
      : 'Nothing shipped in this window',
    coverageBar: shareBar(withCost, shipped),
    coverageWhy: none > 0
      ? `${n(none)} ${none === 1 ? 'has' : 'have'} none${perCarrier.length > 0 ? ` (${perCarrier.join(', ')})` : ''}. ${none === 1 ? 'It is' : 'They are'} left out of the average.`
      : null,
  }
}

// ── Carriers ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface CarrierRow {
  id: string
  name: string
  estimated: boolean
  count: string
  /** The server's average over the shipments that carry a cost; "—" when none does. */
  avg: string
  total: string
  late: string
  hot: boolean
}

export function carrierRows(a: AnalyticsAnswer): CarrierRow[] {
  return busiestFirst(a.byCarrier, (c) => c.count, (c) => c.carrierCode).map((c) => ({
    id: c.carrierCode,
    name: carrierWords(c.carrierCode),
    estimated: c.estimated,
    count: n(c.count),
    avg: c.costCount > 0 ? labelCost(c.avgCostCents) : '—',
    total: c.costCount > 0 ? labelCost(c.totalCostCents) : 'No cost stored',
    late: rateWords(c.lateRate),
    hot: lateHot(c.lateRate),
  }))
}

// ── On time: by channel · by market ──────────────────────────────────────────────────────────────────────────────────

const CHANNEL_WORDS: Record<string, string> = {
  AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', WOOCOMMERCE: 'WooCommerce', ETSY: 'Etsy', MANUAL: 'Manual orders',
}

/** An order channel in words ("EBAY" → "eBay"); an unknown code stays as it is. */
export function channelWords(code: string): string {
  return CHANNEL_WORDS[code] ?? code
}

export const SLA_TABS = [{ id: 'channel', label: 'By channel' }, { id: 'market', label: 'By market' }] as const
export type SlaBy = (typeof SLA_TABS)[number]['id']

export interface ChannelRow {
  id: string
  name: string
  count: string
  share: string
  bar: number | null
  late: string
  /** The server's late rate: late ÷ the shipments whose order has a ship-by. */
  rate: string
  hot: boolean
  /** The average time to ship ("14.2 h"). */
  tts: string
}

export interface MarketRow {
  id: string
  name: string
  count: string
  late: string
  rate: string
  hot: boolean
}

export interface OnTimeView {
  /** "412 shipped · 23 late" — the card's sub line (the tiles' numbers). */
  sub: string
  channels: ChannelRow[]
  markets: MarketRow[]
  /** Shipped shipments whose order names no channel: they are in no row (null: none). */
  note: string | null
}

export function onTimeView(a: AnalyticsAnswer): OnTimeView {
  const shipped = a.totals.shipped
  const channels = busiestFirst(a.byChannelSLA, (c) => c.count, (c) => c.channel).map((c) => ({
    id: c.channel,
    name: channelWords(c.channel),
    count: n(c.count),
    share: percentWords(c.count, shipped),
    bar: shareBar(c.count, shipped),
    late: n(c.lateCount),
    rate: rateWords(c.lateRate),
    hot: lateHot(c.lateRate),
    tts: hoursWords(c.avgTimeToShipHours),
  }))
  // A channel with a market and a row with none: "Amazon · no market", so it never reads as Amazon's total.
  const marketed = new Set(a.byMarketplaceSLA.filter((m) => m.marketplace).map((m) => m.channel))
  // Grouped under their channel (the board's channels.flatMap): channels busiest first, then the busiest market inside.
  const channelCount = new Map<string, number>()
  for (const m of a.byMarketplaceSLA) channelCount.set(m.channel, (channelCount.get(m.channel) ?? 0) + m.count)
  for (const c of a.byChannelSLA) channelCount.set(c.channel, c.count)
  const grouped = [...a.byMarketplaceSLA].sort((x, y) =>
    (channelCount.get(y.channel) ?? 0) - (channelCount.get(x.channel) ?? 0) || x.channel.localeCompare(y.channel)
    || y.count - x.count || (x.marketplace ?? '').localeCompare(y.marketplace ?? ''))
  const markets = grouped.map((m) => ({
    id: `${m.channel}:${m.marketplace ?? '?'}`,
    name: m.marketplace
      ? `${channelWords(m.channel)} ${m.marketplace}`
      : `${channelWords(m.channel)}${marketed.has(m.channel) ? ' · no market' : ''}`,
    count: n(m.count),
    late: n(m.lateCount),
    rate: rateWords(m.lateRate),
    hot: lateHot(m.lateRate),
  }))
  const inRows = a.byChannelSLA.reduce((sum, c) => sum + c.count, 0)
  const outside = shipped - inRows
  return {
    sub: `${n(shipped)} shipped · ${n(a.sla.late)} late`,
    channels,
    markets,
    note: outside > 0
      ? `${countNoun(outside, 'shipped shipment')} ${outside === 1 ? 'has' : 'have'} no order channel and ${outside === 1 ? 'is' : 'are'} in no row.`
      : null,
  }
}

/** The late rate's meaning under the on-time tables. */
export const ON_TIME_NOTE = 'Late rate = shipped after the ship-by ÷ the shipments whose order has a ship-by.'

// ── Packed by ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** 11 → "11 min", 120 → "120 min" (board O29 writes minutes); unknown → "—". */
export function minutesWords(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes)) return '—'
  return `${Math.round(minutes).toLocaleString('en-GB')} min`
}

export const TEAMMATE = 'A teammate'

export interface PackerRow {
  id: string
  /** The person's name, or the old free-text value as it was saved; an e-mail of either kind is "A teammate". */
  name: string
  /** A value that names no user: drawn muted with the "old free-text entry" tag. */
  old: boolean
  count: string
  cycle: string
  /** "(198)" — the parcels the median counts; empty with no median. */
  samples: string
}

/** A packer's label: the user's name, else "A teammate" for a user or a hidden entry, else the free text as saved. */
const packerLabel = (p: AnalyticsPacker): string => p.displayName ?? (p.known || p.hidden ? TEAMMATE : p.operator)

export function packerRows(a: AnalyticsAnswer): PackerRow[] {
  return busiestFirst(a.byPicker, (p) => p.count, packerLabel).map((p) => ({
    id: p.operator,
    name: packerLabel(p),
    old: !p.known && !p.hidden,
    count: n(p.count),
    cycle: minutesWords(p.medianCycleMinutes),
    samples: p.medianCycleMinutes == null ? '' : `(${n(p.samples)})`,
  }))
}

/** Shipped parcels with no packer (nor picker) stored: they are in no Packed by row (v-eod SHOULD: say how many). */
export function noPackerWords(a: AnalyticsAnswer): string | null {
  const counted = a.byPicker.reduce((sum, p) => sum + p.count, 0)
  const none = a.totals.shipped - counted
  return none > 0 ? `No packer stored: ${countNoun(none, 'shipment')}` : null
}

export const OLD_ENTRY_TIP = 'Saved before names were stored with each pack'
export const PACKED_NOTE = 'Created to packed = from the shipment being created to Packed; (n) = parcels counted (over 7 days left out). Packed by = who packed (else who picked).'

/** The tables' empty states. */
export const EMPTY = {
  cost: 'No shipped shipment carries a cost in this window.',
  carriers: 'Nothing shipped in this window.',
  onTime: 'No shipped shipment names its order channel in this window.',
  packed: 'No packer is stored for the parcels shipped in this window.',
} as const

// ── Held controls and states ─────────────────────────────────────────────────────────────────────────────────────────

/** Export CSV is drawn held: the read has no CSV export yet (R3 §1.10). */
export const EXPORT_HELD = 'Coming later: the analytics read has no CSV export yet.'

export const PAGE_TITLE = 'Analytics'
export const PAGE_SUB = 'How fast we ship, how often we are late and what labels cost'
/** Board O29AnalyticsPhone's shorter line under the title. */
export const PAGE_SUB_PHONE = 'Shipping speed, late rate, label cost'

/** A refused read (403) in words; any other failure keeps the server's own words. */
export function readFailedWords(status: number, serverWords: string | null): string {
  if (status === 403) return 'You need the Manage outbound permission to see outbound analytics.'
  return serverWords ?? `Nexus answered ${status}.`
}
