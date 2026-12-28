/** RPT.10 — client contract for KPI totals, period comparison and the trend series. */
import { getBackendUrl } from '@/lib/backend-url'
import type { ColumnFormat, ReportParams } from './report-api'

export type CompareMode = 'none' | 'previous' | 'yoy'

export interface KpiMetric {
  id: string
  label: string
  format: ColumnFormat
  /** null = neither direction is an improvement (spend), so no colour is applied. */
  betterWhen: 'higher' | 'lower' | null
  current: number | null
  previous: number | null
  /** The number of the days that the change counts, when it is another one than `current`. */
  counted?: number | null
  deltaPct: number | null
  /** This person may not see it. */
  hidden?: boolean
}

export interface SummaryResult {
  reportId: string
  /** All numbers are of the markets that pay in this currency; the others are in `currencies`. */
  currency: string
  currencies?: string[]
  compare: CompareMode
  window: { from: string | null; to: string | null }
  comparisonWindow: { from: string | null; to: string | null } | null
  /** AM-16 — the current side of the change: the window, or its complete days when it runs into today. */
  comparedWindow?: { from: string; to: string; todayLeftOut: boolean; /** The last days of all markets have not come yet. */ lateDays?: number; /** So many days (weeks: `weekly`) of a market have numbers on one side only. */ leftOut?: Array<{ market: string; days: number }>; weekly?: boolean } | null
  /** Files that were read in: these days stand in the sums twice. */
  sharedDays?: { lines: number; from: string; to: string } | null
  /** The same files: they can be the same, and one of two files lacks the column that would tell it. Both count. */
  unsure?: { lines: number; from: string; to: string } | null
  /** The same files: lines with more days than were chosen. They have one sum, so they are not in the numbers. */
  notWhole?: { lines: number; from: string; to: string } | null
  metrics: KpiMetric[]
  series: Array<Record<string, number | string | null>>
  bucket: 'day' | 'week' | 'month'
  timeSeries: boolean
  noSeriesReason: string | null
  elapsedMs: number
}

export async function fetchSummary(
  p: ReportParams, compare: CompareMode, signal?: AbortSignal, currency?: string | null, /** The server is asked, whatever the browser kept. */ again = false,
): Promise<SummaryResult> {
  const qs = new URLSearchParams({ reportId: p.reportId, compare })
  if (currency) qs.set('currency', currency)
  if (p.from) qs.set('from', p.from)
  if (p.to) qs.set('to', p.to)
  if (p.marketplaces.length) qs.set('marketplaces', p.marketplaces.join(','))
  if (p.adProducts.length) qs.set('adProducts', p.adProducts.join(','))
  if (p.search.trim()) qs.set('search', p.search.trim())
  const res = await fetch(`${getBackendUrl()}/api/advertising/reporting/summary?${qs}`, {
    credentials: 'include', ...(again ? { cache: 'reload' as const } : {}), signal,
  })
  if (!res.ok) {
    const b = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(b?.error ?? `Summary failed (${res.status})`)
  }
  return (await res.json()) as SummaryResult
}
