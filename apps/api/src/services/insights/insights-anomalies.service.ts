/**
 * IH.9 — z-score anomaly detection.
 *
 * Pulls daily series for revenue, order count, return count, ad
 * spend, and per-channel revenue across a 90-day reference window
 * (regardless of the operator's chosen window), computes mean + std,
 * and flags any day in the on-screen window whose value sits more
 * than 2 std from the trailing mean. Each anomaly carries severity
 * (info/attention/critical) based on the absolute z-score.
 *
 * Where IH.1's WhatChanged feed is "did the totals move", IH.9 is
 * "did a single day spike or drop unexpectedly". The two work
 * together: WhatChanged surfaces the rollup, Anomalies surfaces the
 * specific event driving the rollup.
 */

import prisma from '../../db.js'
import { type InsightsFilters, resolveWindowRange } from './index.js'
import { readAds } from '../numbers/ads.js'
import { readBook, tally } from '../numbers/numbers.js'
import { addDays, dayOf, daysOf, rangeOfDays, type Range } from '../numbers/period.js'
import { readingContext } from '../numbers/sales.js'

export type AnomalySeverity = 'info' | 'attention' | 'critical'
export type AnomalyKind =
  | 'REVENUE_SPIKE'
  | 'REVENUE_DROP'
  | 'ORDERS_SPIKE'
  | 'ORDERS_DROP'
  | 'RETURN_SPIKE'
  | 'AD_SPEND_SPIKE'
  | 'CHANNEL_DROP'

export interface AnomalyPoint {
  id: string
  date: string
  kind: AnomalyKind
  severity: AnomalySeverity
  headline: string
  observedValue: number
  expectedMean: number
  expectedStd: number
  zScore: number
  context?: { channel?: string }
}

export interface AnomalyReport {
  window: { from: string; to: string }
  referenceWindow: { from: string; to: string }
  items: AnomalyPoint[]
  /** false: there are too few days before the period to say what is normal. */
  enoughDays: boolean
  summary: {
    critical: number
    attention: number
    info: number
  }
}

function stats(values: number[]): { mean: number; std: number } {
  if (values.length === 0) return { mean: 0, std: 0 }
  const mean = values.reduce((s, v) => s + v, 0) / values.length
  const variance =
    values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length
  return { mean, std: Math.sqrt(variance) }
}

/** Fewer days before the period say nothing: then the report says that, and not that everything is normal. */
const MIN_DAYS = 14

function severityFor(z: number): AnomalySeverity {
  const abs = Math.abs(z)
  if (abs >= 3) return 'critical'
  if (abs >= 2.25) return 'attention'
  return 'info'
}

interface Series {
  byDay: Map<string, number>
  channels?: Map<string, Map<string, number>>
}

async function loadSeries(range: Range, filters: InsightsFilters): Promise<{ revenue: Series; orders: Series; returns: Series; adSpend: Series }> {
  const ctx = await readingContext()
  const [book, ads, returnRows] = await Promise.all([
    readBook(range, filters, { ctx, costs: false }),
    readAds({ firstDay: range.firstDay, lastDay: range.lastDay, lastDayShare: 1 }, ctx, filters),
    prisma.return.findMany({ where: { createdAt: { gte: range.from, lt: range.to }, status: { not: 'REJECTED' } }, select: { createdAt: true } }),
  ])
  const add = (map: Map<string, number>, day: string, n: number) => map.set(day, (map.get(day) ?? 0) + n)
  const revenue: Series = { byDay: new Map(), channels: new Map() }
  const orders: Series = { byDay: new Map() }
  for (const [day, t] of tally(book, (f) => (f.kind === 'SALE' ? f.day : null))) { revenue.byDay.set(day, t.sales / 100); orders.byDay.set(day, t.orders) }
  for (const [key, t] of tally(book, (f) => (f.kind === 'SALE' ? `${f.channel}|${f.day}` : null))) {
    const [channel, day] = key.split('|')
    const own = revenue.channels!.get(channel) ?? new Map<string, number>()
    revenue.channels!.set(channel, own)
    add(own, day, t.sales / 100)
  }
  const returns: Series = { byDay: new Map() }
  for (const r of returnRows) add(returns.byDay, dayOf(r.createdAt, ctx.place.timeZone), 1)
  const adSpend: Series = { byDay: new Map() }
  // Only days Amazon has sent: a guessed day is no news.
  for (const l of ads.lines) if (l.how === 'REAL') add(adSpend.byDay, l.day, l.eur / 100)
  return { revenue, orders, returns, adSpend }
}

function detectFromSeries(
  series: Series,
  windowDays: string[],
  referenceDays: string[],
  spikeKind: AnomalyKind,
  dropKind: AnomalyKind,
  formatValue: (v: number) => string,
  invertDrop = false,
): AnomalyPoint[] {
  const referenceValues = referenceDays
    .map((d) => series.byDay.get(d) ?? 0)
    .filter((_, i, arr) => i < arr.length - windowDays.length)
  if (referenceValues.length < MIN_DAYS) return []
  const { mean, std } = stats(referenceValues)
  if (std === 0) return []
  const items: AnomalyPoint[] = []
  for (const dk of windowDays) {
    const v = series.byDay.get(dk) ?? 0
    const z = (v - mean) / std
    if (Math.abs(z) < 2) continue
    const kind = z > 0 ? spikeKind : dropKind
    const severity = severityFor(z)
    const isSpike = z > 0
    items.push({
      id: `${kind}-${dk}`,
      date: dk,
      kind,
      severity: invertDrop && isSpike ? 'attention' : severity,
      headline: `${isSpike ? 'Spike' : 'Drop'}: ${formatValue(v)} on ${dk}, expected ~${formatValue(mean)} (z=${z.toFixed(1)})`,
      observedValue: Math.round(v),
      expectedMean: Math.round(mean),
      expectedStd: Math.round(std * 10) / 10,
      zScore: Math.round(z * 10) / 10,
    })
  }
  return items
}

export async function computeAnomalies(
  filters: InsightsFilters,
): Promise<AnomalyReport> {
  const current = resolveWindowRange(filters)
  const zone = filters.timeZone ?? 'Europe/Rome'
  // Whole days only: today is not over, and half a day always looks like a drop.
  const today = dayOf(new Date(), zone)
  const lastDay = [dayOf(new Date(current.to.getTime() - 1), zone), addDays(today, -1)].sort()[0]
  const firstDay = dayOf(current.from, zone)
  const reference = rangeOfDays(addDays(lastDay, -89), lastDay, zone)
  const referenceData = await loadSeries(reference, filters)
  const windowDays = firstDay <= lastDay ? daysOf(firstDay, lastDay) : []
  const referenceDays = daysOf(reference.firstDay, reference.lastDay)

  const fmtEur = (v: number) =>
    new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(v)
  const fmtN = (v: number) => new Intl.NumberFormat('it-IT').format(Math.round(v))

  const items: AnomalyPoint[] = [
    ...detectFromSeries(
      referenceData.revenue,
      windowDays,
      referenceDays,
      'REVENUE_SPIKE',
      'REVENUE_DROP',
      fmtEur,
    ),
    ...detectFromSeries(
      referenceData.orders,
      windowDays,
      referenceDays,
      'ORDERS_SPIKE',
      'ORDERS_DROP',
      fmtN,
    ),
    ...detectFromSeries(
      referenceData.returns,
      windowDays,
      referenceDays,
      'RETURN_SPIKE',
      'RETURN_SPIKE',
      fmtN,
      true,
    ).filter((p) => p.zScore > 0),
    ...detectFromSeries(
      referenceData.adSpend,
      windowDays,
      referenceDays,
      'AD_SPEND_SPIKE',
      'AD_SPEND_SPIKE',
      fmtEur,
      true,
    ).filter((p) => p.zScore > 0),
  ]

  if (referenceData.revenue.channels) {
    for (const [channel, byDay] of referenceData.revenue.channels.entries()) {
      const seriesObj: Series = { byDay }
      const channelItems = detectFromSeries(
        seriesObj,
        windowDays,
        referenceDays,
        'REVENUE_SPIKE',
        'CHANNEL_DROP',
        fmtEur,
      ).filter((p) => p.zScore < 0)
      for (const item of channelItems) {
        items.push({
          ...item,
          id: `CHANNEL_DROP-${channel}-${item.date}`,
          headline: `${channel} ${item.headline.toLowerCase()}`,
          context: { channel },
        })
      }
    }
  }

  items.sort(
    (a, b) =>
      ({ critical: 0, attention: 1, info: 2 })[a.severity] -
        ({ critical: 0, attention: 1, info: 2 })[b.severity] ||
      Math.abs(b.zScore) - Math.abs(a.zScore),
  )

  return {
    window: { from: current.from.toISOString(), to: current.to.toISOString() },
    referenceWindow: {
      from: reference.from.toISOString(),
      to: reference.to.toISOString(),
    },
    items,
    enoughDays: referenceDays.length - windowDays.length >= MIN_DAYS,
    summary: {
      critical: items.filter((i) => i.severity === 'critical').length,
      attention: items.filter((i) => i.severity === 'attention').length,
      info: items.filter((i) => i.severity === 'info').length,
    },
  }
}
