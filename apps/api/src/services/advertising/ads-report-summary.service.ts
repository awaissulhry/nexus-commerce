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
import { METRIC_DIRECTION, type BetterWhen, type ColumnFormat } from './ads-report-specs.js'
import type { ReportQuery } from './ads-report-runner.service.js'
import { lastCompleteDay } from '../ads-core/date-range.js'

export type CompareMode = 'none' | 'previous' | 'yoy'
export type Bucket = 'day' | 'week' | 'month'

export interface KpiMetric {
  id: string
  label: string
  format: ColumnFormat
  betterWhen: BetterWhen
  current: number | null
  previous: number | null
  /** The number of the days that the change counts, when they are fewer than the window (`days`, `weeks`). */
  counted?: number | null
  /** Fractional change. null when there is no comparison or no baseline. */
  deltaPct: number | null
  /** The one who asks may not see it. */
  hidden?: boolean
}

interface Span { from: string; to: string }
/** The current side of a change. `lateDays`: so many days at its end have no number yet and are not in it. `days`, `weeks`: only so many have numbers on both sides. */
export interface ComparedWindow extends Span { todayLeftOut: boolean; lateDays?: number; days?: number; weeks?: number }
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
    const shift = (d: Date) => {
      const x = new Date(d)
      x.setUTCFullYear(x.getUTCFullYear() - 1)
      return iso(x)
    }
    return { from: shift(a), to: shift(b) }
  }
  const days = Math.round((b.getTime() - a.getTime()) / MS_DAY) + 1
  const prevTo = new Date(a.getTime() - MS_DAY)
  const prevFrom = new Date(prevTo.getTime() - (days - 1) * MS_DAY)
  return { from: iso(prevFrom), to: iso(prevTo) }
}

/**
 * A change counts only the days that have numbers on both sides, as in Business (places/sums.ts). Amazon sends the last days late, and
 * the numbers of a new shop begin somewhere: counted as zero, the first was a drop and the second a rise that never were.
 * `first`: the first day before with a number; `last`: the last day of the window with one. Null: no day has both. Pure.
 */
export function onBothSides(compared: ComparedWindow, before: Span, first: string | null, last: string | null): { compared: ComparedWindow; before: Span } | null {
  if (!first || !last) return { compared, before } // one side is empty: there is no change to tell, and none is made up
  const early = Math.max(0, gap(before.from, first)), late = Math.max(0, gap(last, compared.to)), days = gap(compared.from, compared.to) + 1 - early - late
  if (days <= 0) return null
  if (!early && !late) return { compared, before }
  return { compared: { ...compared, from: move(compared.from, early), to: move(compared.to, -late), ...(late ? { lateDays: late } : {}), ...(early ? { days } : {}) }, before: { from: move(before.from, early), to: move(before.to, -late) } }
}

/** The same for a report with one line a week: 30 days hold four weeks or five, so the newest weeks of each side are set side by side. Pure. */
export function sameWeeks(compared: ComparedWindow, before: Span, starts: readonly string[]): { compared: ComparedWindow; before: Span } | null {
  const inside = (w: Span) => starts.filter((x) => x >= w.from && x <= w.to).sort(), now = inside(compared), then = inside(before), weeks = Math.min(now.length, then.length)
  if (!weeks) return { compared, before }
  if (now.length === then.length) return { compared, before }
  return { compared: { ...compared, from: now[now.length - weeks]!, weeks }, before: { from: then[then.length - weeks]!, to: before.to } }
}

/** Postgres date_trunc unit for a bucket. */
const TRUNC: Record<Bucket, string> = { day: 'day', week: 'week', month: 'month' }

export async function reportSummary(
  asked: ReportQuery & { compare?: CompareMode; metrics?: string[]; /** Markets of two currencies: the one to tell. */ currency?: string | null },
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

  const totalsFor = async (from: string | null, to: string | null) => {
    const { whereSql, params } = buildFiltersFor(spec, { ...q, from, to })
    const sel = metrics.map((m) => `${m.sql} AS "${m.id}"`).join(', ')
    const rows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
      `SELECT ${sel} FROM ${spec.from} ${whereSql}`, ...params,
    )
    return rows[0] ?? {}
  }

  // AM-16 — both sides of the change hold complete days. When the window runs into today, the change is taken on
  // its days through yesterday (one more query); the tile still shows the whole window.
  const now0 = comparedWindow(compare, q.from ?? null, q.to ?? null, lastCompleteDay()), before0 = now0 ? comparisonWindow(compare, now0.from, now0.to) : null
  // Asked of all lines of these markets, without the search: a campaign that stopped is not late, its drop is real.
  const daysWith = async (w: Span, which: 'ASC' | 'DESC' | 'ALL'): Promise<string[]> => {
    const { whereSql, params } = buildFiltersFor(spec, { reportId: q.reportId, marketplaces: q.marketplaces, from: w.from, to: w.to } as ReportQuery)
    const rows = await prisma.$queryRawUnsafe<Array<{ day: string }>>(`SELECT ${which === 'ALL' ? 'DISTINCT ' : ''}TO_CHAR(${spec.dateCol}, 'YYYY-MM-DD') AS day FROM ${spec.from} ${whereSql} ${which === 'ALL' ? '' : `ORDER BY ${spec.dateCol} ${which} LIMIT 1`}`, ...params)
    return rows.map((r) => r.day)
  }
  const sides = !now0 || !before0 ? null
    : spec.timeSeries === false ? { compared: now0, before: before0 }
      : spec.weekly ? sameWeeks(now0, before0, (await Promise.all([daysWith(now0, 'ALL'), daysWith(before0, 'ALL')])).flat())
        : await Promise.all([daysWith(before0, 'ASC'), daysWith(now0, 'DESC')]).then(([first, last]) => onBothSides(now0, before0, first[0] ?? null, last[0] ?? null))
  const compared = sides?.compared ?? null, cmpWin = sides?.before ?? null
  const [cur, curCompared, prev] = await Promise.all([
    totalsFor(q.from ?? null, q.to ?? null),
    compared && (compared.from !== q.from || compared.to !== q.to) ? totalsFor(compared.from, compared.to) : Promise.resolve(null),
    cmpWin ? totalsFor(cmpWin.from, cmpWin.to) : Promise.resolve({} as Record<string, unknown>),
  ])

  const num = (v: unknown): number | null => {
    if (v == null) return null
    const n = typeof v === 'bigint' ? Number(v) : Number(v as number)
    return Number.isFinite(n) ? n : null
  }

  const kpis: KpiMetric[] = metrics.map((m) => {
    const c = num(cur[m.id])
    const cc = curCompared ? num(curCompared[m.id]) : c
    const p = cmpWin ? num(prev[m.id]) : null
    // A delta needs a real baseline. 0 → 5 is not "+∞%", it is "new", and
    // rendering infinity would be worse than rendering nothing.
    const deltaPct = cc != null && p != null && p !== 0 ? (cc - p) / Math.abs(p) : null
    return {
      id: m.id, label: m.label, format: m.format,
      betterWhen: customDirection.get(m.id) ?? METRIC_DIRECTION[m.id] ?? null,
      current: c, previous: p, deltaPct, ...(compared?.days || compared?.weeks ? { counted: cc } : {}), ...(m.hidden ? { hidden: true } : {}),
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
    comparisonWindow: cmpWin,
    comparedWindow: cmpWin ? compared : null,
    metrics: kpis,
    series,
    bucket,
    timeSeries,
    noSeriesReason,
    elapsedMs: Date.now() - started,
  }
}
