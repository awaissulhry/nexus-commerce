/**
 * GET /advertising/overview/today — the ads of Amazon today, hour by hour, against the same weekday a week ago. The hours come from
 * Amazon's stream (AmazonAdsHourlyPerformance, kept in UTC); the page speaks of the day of the markets, so an hour is counted from
 * the midnight of Rome.
 */
import type { AdsOverviewToday } from '@nexus/shared/ads-overview'
import { ADS_CLOCK, dayIn } from './clock.js'
import { hundredthsToMinor } from '../places/sums.js'
import { microsPerMinor, rawMarkets } from '../manager/scope.js'
import { chosenPlaces, type ChoiceQuery } from '../places/places.service.js'
import { read } from '../manager/run.js'
import { romeMidnight } from '../top-bar/top-bar.service.js'

const HOUR = 3_600_000, DAY = 24 * HOUR
export interface HourRow { at: Date; market: string; currency: string; micros: number; sales: number; orders: number; clicks: number; views: number }

/** Pure: the rows of today and of the same weekday, as the page draws them. */
export function todayOf(rows: readonly HourRow[], start: Date, weekAgo: Date): Omit<AdsOverviewToday, 'day'> {
  const now = rows.filter((r) => r.at >= start), old = rows.filter((r) => r.at < start), sum = <T>(xs: readonly T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)
  // On the day the clock changes there are 23 or 25 hours: the last one takes what is over.
  const hourOf = (r: HourRow, from: Date) => Math.min(23, Math.floor((r.at.getTime() - from.getTime()) / HOUR)), last = now.length ? Math.max(...now.map((r) => hourOf(r, start))) : -1
  const views = sum(now, (r) => r.views), byMarket = new Map<string, number>(); for (const r of now) byMarket.set(r.market, (byMarket.get(r.market) ?? 0) + r.views)
  const money = [...new Set(rows.map((r) => r.currency))].map((currency) => {
    const minor = (xs: readonly HourRow[]) => Math.round(sum(xs, (r) => r.micros) / microsPerMinor(currency)), a = now.filter((r) => r.currency === currency), b = old.filter((r) => r.currency === currency)
    const hours = Array.from({ length: 24 }, (_, h) => ({ h, spendCents: h <= last ? minor(a.filter((r) => hourOf(r, start) === h)) : null, usualCents: minor(b.filter((r) => hourOf(r, weekAgo) === h)) }))
    return { currency, spendCents: minor(a), salesCents: hundredthsToMinor(sum(a, (r) => r.sales), currency), usualCents: sum(hours.filter((x) => x.h <= last), (x) => x.usualCents), usualDayCents: minor(b), hours }
  }).filter((m) => m.spendCents || m.salesCents || m.usualDayCents).sort((x, y) => y.spendCents - x.spendCents || y.usualDayCents - x.usualDayCents)
  return {
    until: now.length ? new Date(Math.max(...now.map((r) => r.at.getTime())) + HOUR).toISOString() : null, money,
    orders: sum(now, (r) => r.orders), clicks: sum(now, (r) => r.clicks), views, markets: views ? [...byMarket].map(([market, v]) => ({ market, pct: (v / views) * 100 })).sort((x, y) => y.pct - x.pct) : [],
  }
}

export async function overviewToday(q: ChoiceQuery, now: Date = new Date()): Promise<AdsOverviewToday> {
  const start = romeMidnight(now), weekAgo = romeMidnight(new Date(start.getTime() - 7 * DAY + HOUR)), end = romeMidnight(new Date(weekAgo.getTime() + DAY + 2 * HOUR))
  const { places } = await chosenPlaces(q), raws = places.flatMap((p) => (p.channel === 'AMAZON' && p.market ? rawMarkets('AMAZON', p.market).map((raw) => [raw, p.market!] as const) : [])), marketOf = new Map(raws)
  // By a list of days, so that the index of the days is used; the exact hours are cut after that.
  const rows = raws.length ? await read<Omit<HourRow, 'market'> & { raw: string }>(`
    SELECT x.at, x.raw, x.currency, x.micros, x.sales, x.orders, x.clicks, x.views FROM (
      SELECT p.date + make_interval(hours => p.hour) AS at, p.marketplace AS raw, p."currencyCode" AS currency, SUM(p."costMicros")::float8 AS micros, COALESCE(SUM(p."sales7dCents"), 0)::float8 AS sales,
             COALESCE(SUM(p."orders7d"), 0)::float8 AS orders, SUM(p.clicks)::float8 AS clicks, SUM(p.impressions)::float8 AS views
        FROM "AmazonAdsHourlyPerformance" p
       WHERE p."entityType" = 'CAMPAIGN' AND p.marketplace = ANY($1::text[]) AND p.date = ANY($2::date[]) GROUP BY 1, 2, 3) x`,
  [[...marketOf.keys()], [...new Set([start, now, weekAgo, end].map((d) => d.toISOString().slice(0, 10)))]]) : []
  const hours = rows.map((r) => ({ ...r, at: new Date(r.at), market: marketOf.get(r.raw)! })).filter((r) => r.at >= start || (r.at >= weekAgo && r.at < end))
  return { day: dayIn(now, ADS_CLOCK), ...todayOf(hours, start, weekAgo) }
}
