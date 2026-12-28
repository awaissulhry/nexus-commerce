/**
 * RPT.10 — KPI totals, period comparison, and the trend series.
 *
 * Runs the SAME metric SQL as the grid and the export, over the same filters,
 * so a headline number can never disagree with the table beneath it. The only
 * thing that changes between the current and comparison figures is the date
 * window — everything else is byte-identical, which is what makes the delta mean
 * something.
 *
 * Derived metrics are recomputed per period, never differenced: the ACOS of last
 * month is `spend(last month) / sales(last month)`, not `acos(now) - acos(then)`.
 */
import prisma from '../../db.js'
import { reportMoney } from './ads-report-currency.js'
import { maySee, type Sees } from './ads-report-rights.js'
import { getSpec, buildFiltersFor } from './ads-report-runner.service.js'
import { METRIC_DIRECTION, SHARED_DAYS, type BetterWhen, type ColumnFormat } from './ads-report-specs.js'
import type { ReportQuery } from './ads-report-runner.service.js'
import { lastCompleteDay } from '../ads-core/date-range.js'
import { amazonDaysSent } from './places/amazon.js'

export type CompareMode = 'none' | 'previous' | 'yoy'
export type Bucket = 'day' | 'week' | 'month'

export interface KpiMetric {
  id: string
  label: string
  format: ColumnFormat
  betterWhen: BetterWhen
  current: number | null
  previous: number | null
  /** The number of the days that the change counts, when it is another one than `current`. */
  counted?: number | null
  /** Fractional change. null when there is no comparison or no baseline. */
  deltaPct: number | null
  /** Asked with `wholeBefore`: all days before, also the ones that the change does not count. Never set it against `current`: `deltaPct` is the change. */
  before?: number | null
  /** The one who asks may not see it. */
  hidden?: boolean
}

interface Span { from: string; to: string }
/**
 * The current side of a change. A day of a market counts only when it and its day before both have numbers. `lateDays`: the last days of
 * all markets have not come yet. `leftOut`: so many days (weeks, in a report with one line a week) of a market are not in it.
 */
export interface ComparedWindow extends Span { todayLeftOut: boolean; lateDays?: number; leftOut?: Array<{ market: string; days: number }>; weekly?: boolean }
export interface SummaryResult {
  reportId: string
  /** All numbers here are of the markets that pay in this currency; the others are in `currencies`. */
  currency: string
  currencies: string[]
  compare: CompareMode
  window: { from: string | null; to: string | null }
  comparisonWindow: { from: string | null; to: string | null } | null
  /**
   * AM-16 — the CURRENT side of the change: `window`, or its complete days when it runs into today (today has no
   * daily report yet and is never on one side only). null when there is no comparison.
   */
  comparedWindow: ComparedWindow | null
  /** Files that were read in: these days stand in more than one line of the same thing, so the sums count them twice. */
  sharedDays?: { lines: number; from: string; to: string } | null
  metrics: KpiMetric[]
  /** Empty when the report has no meaningful timeline. */
  series: Array<Record<string, number | string | null>>
  bucket: Bucket
  timeSeries: boolean
  /** Stated plainly when there is no chart, so absence never reads as breakage. */
  noSeriesReason: string | null
  elapsedMs: number
}

const MS_DAY = 86_400_000
const iso = (d: Date) => d.toISOString().slice(0, 10)
const parse = (s: string) => new Date(`${s}T00:00:00Z`)
const gap = (from: string, to: string) => Math.round((parse(to).getTime() - parse(from).getTime()) / MS_DAY)
const move = (day: string, by: number) => iso(new Date(parse(day).getTime() + by * MS_DAY))

/**
 * Bucket width from the span. A 400-day window drawn daily is 400 unreadable
 * marks; a 7-day window drawn monthly is one.
 */
export function pickBucket(from: string | null, to: string | null): Bucket {
  if (!from || !to) return 'day'
  const days = Math.round((parse(to).getTime() - parse(from).getTime()) / MS_DAY) + 1
  if (days <= 31) return 'day'
  if (days <= 180) return 'week'
  return 'month'
}

/**
 * AM-16 — the current side of a comparison: COMPLETE DAYS ONLY. A window that runs past `lastComplete` (yesterday)
 * is compared on its days through yesterday; a window of today alone has nothing to compare (null).
 */
export function comparedWindow(
  mode: CompareMode, from: string | null, to: string | null, lastComplete: string,
): { from: string; to: string; todayLeftOut: boolean } | null {
  if (mode === 'none' || !from || !to) return null
  if (to <= lastComplete) return { from, to, todayLeftOut: false }
  if (from > lastComplete) return null
  return { from, to: lastComplete, todayLeftOut: true }
}

/**
 * The comparison window.
 *
 * `previous` is the SAME NUMBER OF DAYS immediately before the current window —
 * not "last month", which would compare 31 days against 28 and report a fake 10%
 * drop every March. Pass it the COMPARED window (`comparedWindow`), so both sides
 * hold complete days.
 */
export function comparisonWindow(
  mode: CompareMode, from: string | null, to: string | null,
): { from: string; to: string } | null {
  if (mode === 'none' || !from || !to) return null
  const a = parse(from)
  const b = parse(to)
  if (mode === 'yoy') {
    // The same weekdays, 52 weeks before, as on the page Business: a Sunday is not set beside a Monday.
    return { from: move(from, -364), to: move(to, -364) }
  }
  const days = Math.round((b.getTime() - a.getTime()) / MS_DAY) + 1
  const prevTo = new Date(a.getTime() - MS_DAY)
  const prevFrom = new Date(prevTo.getTime() - (days - 1) * MS_DAY)
  return { from: iso(prevFrom), to: iso(prevTo) }
}

type OfDays = Array<[market: string, day: string]>
export interface Pairs { /** The days of the window, and of the days before, that do not count. */ now: OfDays; before: OfDays; said: Pick<ComparedWindow, 'lateDays' | 'leftOut' | 'weekly'> }
/**
 * A change counts a day of a market only when it was read and the same day before was read, the rule of the page Business (places/sums.ts):
 * so both say the same. Amazon sends the last days late, and the numbers of a new market begin somewhere: counted as zero, the first was
 * a drop and the second a rise that never were. A report with one line a week (`weekly`) sets the newest weeks beside as many weeks.
 * `read`: the days of each market that have numbers, or that Amazon sent as empty. Null: nothing has both sides. Pure.
 */
export function pairDays(now: Span, before: Span, read: ReadonlyMap<string, ReadonlySet<string>>, weekly = false): Pairs | null {
  const out: Pairs = { now: [], before: [], said: {} }, length = gap(now.from, now.to) + 1, left = new Map<string, string[]>()
  let pairs = 0
  for (const [market, days] of read) {
    const gone: string[] = []
    if (weekly) {
      const inside = (w: Span) => [...days].filter((d) => d >= w.from && d <= w.to).sort(), a = inside(now), b = inside(before), n = Math.min(a.length, b.length)
      for (const day of a.slice(0, a.length - n)) { out.now.push([market, day]); gone.push(day) }
      for (const day of b.slice(0, b.length - n)) { out.before.push([market, day]); gone.push(day) }
      pairs += n
    } else for (let i = 0; i < length; i++) {
      const day = move(now.from, i), then = move(before.from, i)
      if (days.has(day) && days.has(then)) { pairs++; continue }
      out.now.push([market, day]); out.before.push([market, then]); gone.push(day)
    }
    if (gone.length) left.set(market, gone)
  }
  if (!pairs) return null
  const first = [...left.values()][0], tail = !weekly && !!first && left.size === read.size && first.every((day, i) => day === move(now.to, i + 1 - first.length)) && [...left.values()].every((x) => x.join() === first.join())
  out.said = !first ? {} : tail ? { lateDays: first.length } : { leftOut: [...left].map(([market, days]) => ({ market, days: days.length })).sort((a, b) => b.days - a.days || a.market.localeCompare(b.market)), ...(weekly ? { weekly } : {}) }
  return out
}

/** Postgres date_trunc unit for a bucket. */
const TRUNC: Record<Bucket, string> = { day: 'day', week: 'week', month: 'month' }

async function sharedDays(from: string, to: string): Promise<SummaryResult['sharedDays']> {
  const [x] = await prisma.$queryRawUnsafe<Array<{ lines: number; from: string; to: string }>>(SHARED_DAYS, from, to)
  return x?.lines ? x : null
}

export async function reportSummary(
  asked: ReportQuery & { compare?: CompareMode; metrics?: string[]; /** Markets of two currencies: the one to tell. */ currency?: string | null; /** Also the sums of all days before (`before`). */ wholeBefore?: boolean },
  sees: Sees,
): Promise<SummaryResult> {
  const started = Date.now()
  const spec = getSpec(asked.reportId)
  // Money of two currencies is never added: the tiles and the picture tell one currency, with its markets alone.
  const money = await reportMoney(spec, buildFiltersFor(spec, asked)), currency = asked.currency && money.currencies.includes(asked.currency) ? asked.currency : money.currencies[0]!
  const q = money.currencies.length > 1 ? { ...asked, marketplaces: money.marketsOf(currency) } : asked
  const compare: CompareMode = q.compare ?? 'previous'

  // Which metrics get a tile: the caller's choice, else the spec's default
  // columns filtered to metrics, else the first five.
  // Same registry the runner sees, custom metrics included, so a KPI tile and
  // its column can never disagree.
  const { resolveCustomMetrics } = await import('./ads-custom-metrics.service.js')
  const custom = await resolveCustomMetrics(spec.id)
  const allMetrics = [
    ...spec.metrics,
    ...custom.map((c) => ({ id: c.id, label: c.label, format: c.format, sql: c.sql, uses: c.uses })),
  ].map((m) => (maySee(m, sees) ? { ...m, hidden: false } : { ...m, sql: 'NULL::numeric', hidden: true }))
  const customDirection = new Map(custom.map((c) => [c.id, c.betterWhen]))
  const byId = new Map(allMetrics.map((m) => [m.id, m]))
  const wanted = (q.metrics ?? []).filter((id) => byId.has(id))
  const chosen = (wanted.length
    ? wanted
    : spec.defaultColumns.filter((id) => byId.has(id))
  ).slice(0, 6)
  const metrics = (chosen.length ? chosen : allMetrics.slice(0, 5).map((m) => m.id)).map((id) => byId.get(id)!)

  /** `without`: days of a market that do not count. */
  const totalsFor = async (from: string | null, to: string | null, without: OfDays = []) => {
    const { whereSql, params } = buildFiltersFor(spec, { ...q, from, to }), n = params.length
    const not = without.length ? ` AND NOT EXISTS (SELECT 1 FROM unnest($${n + 1}::text[], $${n + 2}::date[]) AS o(m, d) WHERE o.m = ${spec.marketCol} AND o.d = (${spec.dateCol})::date)` : ''
    const sel = metrics.map((m) => `${m.sql} AS "${m.id}"`).join(', ')
    const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT ${sel} FROM ${spec.from} ${whereSql}${not}`, ...params, ...(not ? [without.map(([m]) => m), without.map(([, d]) => d)] : []),
    )
    return rows[0] ?? {}
  }

  // AM-16 — both sides of the change hold complete days. When the window runs into today, the change is taken on
  // its days through yesterday (one more query); the tile still shows the whole window.
  const now0 = comparedWindow(compare, q.from ?? null, q.to ?? null, lastCompleteDay()), before0 = now0 ? comparisonWindow(compare, now0.from, now0.to) : null
  // Asked of all lines of these markets, without the search: a campaign that stopped is not late, its drop is real.
  const daysWithLines = async (w: Span) => {
    const { whereSql, params } = buildFiltersFor(spec, { reportId: q.reportId, marketplaces: q.marketplaces, from: w.from, to: w.to } as ReportQuery)
    return prisma.$queryRawUnsafe<Array<{ market: string; day: string }>>(`SELECT DISTINCT ${spec.marketCol} AS market, TO_CHAR(${spec.dateCol}, 'YYYY-MM-DD') AS day FROM ${spec.from} ${whereSql}`, ...params)
  }
  const sides = async () => {
    if (!now0 || !before0) return null
    let pairs: Pairs | null = { now: [], before: [], said: {} }
    if (spec.timeSeries !== false && spec.marketCol) {
      const lines = (await Promise.all([daysWithLines(now0), daysWithLines(before0)])).flat(), read = new Map<string, Set<string>>()
      for (const x of lines) read.set(x.market, (read.get(x.market) ?? new Set()).add(x.day))
      const sent = spec.readBy === undefined ? null : await Promise.all([now0, before0].map((w) => amazonDaysSent([...read.keys()], w.from, w.to, spec.readBy ?? undefined)))
      for (const w of sent ?? []) for (const [market, days] of w) for (const day of days) read.get(market)!.add(day)
      pairs = pairDays(now0, before0, read, spec.weekly)
    }
    if (!pairs) return null
    const [counted, prev] = await Promise.all([pairs.now.length || now0.from !== q.from || now0.to !== q.to ? totalsFor(now0.from, now0.to, pairs.now) : null, totalsFor(before0.from, before0.to, pairs.before)])
    return { compared: { ...now0, ...pairs.said }, before: before0, counted, prev }
  }
  const [cur, side, whole] = await Promise.all([totalsFor(q.from ?? null, q.to ?? null), sides(), asked.wholeBefore && before0 ? totalsFor(before0.from, before0.to) : null]), compared = side?.compared ?? null

  const num = (v: unknown): number | null => {
    if (v == null) return null
    const n = typeof v === 'bigint' ? Number(v) : Number(v as number)
    return Number.isFinite(n) ? n : null
  }

  const kpis: KpiMetric[] = metrics.map((m) => {
    const c = num(cur[m.id])
    const cc = side?.counted ? num(side.counted[m.id]) : c
    const p = side ? num(side.prev[m.id]) : null
    // A delta needs a real baseline. 0 → 5 is not "+∞%", it is "new", and
    // rendering infinity would be worse than rendering nothing.
    const deltaPct = cc != null && p != null && p !== 0 ? (cc - p) / Math.abs(p) : null
    return {
      id: m.id, label: m.label, format: m.format,
      betterWhen: customDirection.get(m.id) ?? METRIC_DIRECTION[m.id] ?? null,
      current: c, previous: p, deltaPct, ...(asked.wholeBefore ? { before: whole ? num(whole[m.id]) : null } : {}), ...(cc !== c ? { counted: cc } : {}), ...(m.hidden ? { hidden: true } : {}),
    }
  })

  // ── trend series ────────────────────────────────────────────────────────
  const timeSeries = spec.timeSeries !== false
  let series: SummaryResult['series'] = []
  let noSeriesReason: string | null = null
  const bucket = pickBucket(q.from ?? null, q.to ?? null)

  if (!timeSeries) {
    noSeriesReason =
      'Each row of this report covers its own aggregation window, so there is no timeline to draw. The totals above are still exact.'
  } else {
    const { whereSql, params } = buildFiltersFor(spec, q)
    const sel = metrics.map((m) => `${m.sql} AS "${m.id}"`).join(', ')
    const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT TO_CHAR(DATE_TRUNC('${TRUNC[bucket]}', ${spec.dateCol}), 'YYYY-MM-DD') AS bucket, ${sel}
       FROM ${spec.from} ${whereSql}
       GROUP BY 1 ORDER BY 1`,
      ...params,
    )
    series = rows.map((r) => {
      const out: Record<string, number | string | null> = { bucket: String(r.bucket) }
      for (const m of metrics) out[m.id] = num(r[m.id])
      return out
    })
    if (!series.length) noSeriesReason = 'No rows in this window.'
  }

  return {
    reportId: spec.id,
    currency,
    currencies: money.currencies,
    compare,
    window: { from: q.from ?? null, to: q.to ?? null },
    comparisonWindow: before0,
    comparedWindow: compared,
    ...(spec.id === 'console-import' && q.from && q.to ? { sharedDays: await sharedDays(q.from, q.to) } : {}),
    metrics: kpis,
    series,
    bucket,
    timeSeries,
    noSeriesReason,
    elapsedMs: Date.now() - started,
  }
}
