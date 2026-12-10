/**
 * Outbound › Analytics (plan U13; board O29Analytics) — the words and the maths of the page, framework-free: the tests
 * import it in Node. Every number comes from GET /api/fulfillment/outbound/analytics?days= (fulfillment.routes.ts,
 * "O.31: Outbound analytics"); nothing here invents one.
 *
 *   windows       7 · 30 · 90 days (the switch), `?days=` in the address, 30 when it says nothing we know
 *   tiles         Shipped · Median time to ship (p95 · p99) · Late rate · Average label cost (estimated) · Shipments with a cost
 *   trend         the "Shipments per day" bars: height, words per day, the card's sub line and the window's dates
 *   cost insight  the server's cost check (`insights[]`, kind 'cost') in the board's words, with the carriers' own averages
 */

export const ANALYTICS_API = '/api/fulfillment/outbound/analytics'

// ── The server's answer (only the fields this page reads) ────────────────────────────────────────────────────────────

export interface AnalyticsCarrier {
  carrierCode: string
  count: number
  costCount: number
  totalCostCents: number
  avgCostCents: number | null
  lateCount: number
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

export interface AnalyticsAnswer {
  windowDays: number
  totals: { shipped: number; totalCostCents: number; avgCostCents: number | null }
  cost: {
    estimatedCostCents: number
    estimated: boolean
    coverage: { withCost: number; total: number }
  }
  timeToShipHours: { median: number | null; p95: number | null; p99: number | null; count: number }
  sla: { onTime: number; late: number; lateRate: number | null }
  byCarrier: AnalyticsCarrier[]
  trend: Array<{ date: string; ships: number }>
  insights: AnalyticsInsight[]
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
export function analyticsUrl(days: AnalyticsDays): string {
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

/** 173600 → "€1,736.00" (the server converts every cost to EUR cents). Unknown → "—". */
export function eurWords(cents: number | null | undefined): string {
  if (cents == null || !Number.isFinite(cents)) return '—'
  return `€${(cents / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** 123456 → "€1,235": whole euros, for a monthly saving. */
export function wholeEurWords(cents: number): string {
  return `€${Math.round(cents / 100).toLocaleString('en-GB')}`
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The server's day "2026-11-10" (UTC) → "Tue 10 Nov"; with the year → "Tue 10 Nov 2026". */
export function dayWords(date: string, withYear = false): string {
  const d = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return date
  const words = `${WEEKDAY[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}`
  return withYear ? `${words} ${d.getUTCFullYear()}` : words
}

/** A moment's UTC day as "2026-11-09". */
function isoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/**
 * The tiles' window as the server counts it: every shipment shipped in the last `days` × 24 hours before the read, so
 * "Mon 9 Nov – Wed 9 Dec 2026 · last 30 × 24 h · shipped shipments only" (the first day only from the read's hour).
 */
export function windowWords(readAt: number, days: number): string {
  const from = isoDay(readAt - days * 86_400_000)
  return `${dayWords(from)} – ${dayWords(isoDay(readAt), true)} · last ${days} × 24 h · shipped shipments only`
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
}

export const ESTIMATED_TIP = 'Part of this is the Sendcloud method price, not a carrier bill'

/** The five tiles, in the board's order. */
export function tilesFor(a: AnalyticsAnswer, days: number): TileView[] {
  const shipped = a.totals.shipped
  const withSla = a.sla.late + a.sla.onTime
  const t = a.timeToShipHours
  const cover = a.cost.coverage
  return [
    { label: 'Shipped', value: shipped.toLocaleString('en-GB'), hint: `in the last ${days} days`, hot: false, estimated: false },
    {
      label: 'Median time to ship',
      value: hoursWords(t.median),
      hint: shipped === 0 ? 'Nothing shipped in this window'
        : t.count > 0 ? `p95 ${hoursWords(t.p95)} · p99 ${hoursWords(t.p99)}` : 'No shipped order has a purchase date',
      hot: false,
      estimated: false,
    },
    {
      label: 'Late rate',
      // The server's rate: late ÷ the shipments whose order has a ship-by (one with none is neither late nor on time).
      value: percentWords(a.sla.late, withSla),
      hint: withSla > 0 ? `${a.sla.late} late of ${withSla} (after the ship-by)` : 'No shipped order has a ship-by',
      hot: withSla > 0 && a.sla.late / withSla > LATE_HOT,
      estimated: false,
    },
    {
      label: 'Average label cost',
      value: eurWords(a.totals.avgCostCents),
      hint: a.totals.avgCostCents == null ? 'No shipment carries a cost' : `${eurWords(a.totals.totalCostCents)} in all`,
      hot: false,
      estimated: a.cost.estimated,
    },
    {
      label: 'Shipments with a cost',
      value: percentWords(cover.withCost, cover.total),
      hint: `${cover.withCost} of ${cover.total} carry a label cost`,
      hot: false,
      estimated: false,
    },
  ]
}

// ── Trend ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One day of the DS DayBars: its date, its count and its words. */
export interface TrendDay {
  id: string
  value: number
  /** "Tue 8 Dec: 21 shipped" — the server's UTC day by its date, never "Today" (in Italy the UTC day starts at 01:00). */
  label: string
}

export interface TrendView {
  days: TrendDay[]
  /** The card's sub line, from the bars' own days: "398 shipped Tue 10 Nov – Wed 9 Dec (UTC days) · busiest day 21". */
  sub: string
  /** The chart's accessible name. */
  label: string
  /** The axis' words: the first and the last day ("Tue 10 Nov" … "Wed 9 Dec"). */
  start: string
  end: string
}

/**
 * The bars are whole calendar days (UTC) ending today, so their sum is not the Shipped tile (the last `days` × 24 h):
 * the card says its own total and its own dates.
 */
export function trendView(a: AnalyticsAnswer): TrendView {
  const n = a.trend.length
  const days = a.trend.map((d) => ({
    id: d.date,
    value: d.ships,
    label: `${dayWords(d.date)}: ${d.ships} shipped`,
  }))
  const total = a.trend.reduce((sum, d) => sum + Math.max(0, d.ships), 0)
  const busiest = Math.max(0, ...a.trend.map((d) => d.ships))
  const span = n > 0 ? ` ${dayWords(a.trend[0].date)} – ${dayWords(a.trend[n - 1].date)}` : ''
  const sub = `${total.toLocaleString('en-GB')} shipped${span}${n > 0 ? ' (UTC days)' : ''} · busiest day ${busiest}`
  return {
    days,
    sub,
    label: `Shipments per day, ${sub}`,
    start: n > 0 ? dayWords(a.trend[0].date) : '',
    end: n > 0 ? dayWords(a.trend[n - 1].date) : '',
  }
}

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
  const text = `${carrierWords(dear.carrierCode)} costs ${eurWords(delta)} more per shipment than ${carrierWords(cheap.carrierCode)} on average. `
    + `Moving its ${dear.count} shipments would save about ${wholeEurWords(best.savingsCentsPerMonth ?? 0)} a month at this volume.`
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

// ── Held controls and states ─────────────────────────────────────────────────────────────────────────────────────────

/** Export CSV is drawn held: the read has no CSV export yet (R3 §1.10). */
export const EXPORT_HELD = 'Coming later: the analytics read has no CSV export yet.'

export const PAGE_TITLE = 'Analytics'
export const PAGE_SUB = 'How fast we ship, how often we are late and what labels cost'

/** A refused read (403) in words; any other failure keeps the server's own words. */
export function readFailedWords(status: number, serverWords: string | null): string {
  if (status === 403) return 'You need the Manage outbound permission to see outbound analytics.'
  return serverWords ?? `Nexus answered ${status}.`
}
