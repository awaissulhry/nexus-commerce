/**
 * Reporting, "By hour" (GET /api/advertising/insight/hours): today hour by hour beside the same weekday before, and which hour of the
 * week sells. Amazon sends the hours in UTC; a person lives in Rome, so every hour is counted in Rome time, summer time too. The day of
 * a budget at Amazon stays a UTC day: the answer says at which hour in Rome it begins.
 *
 * Only campaigns: Amazon sends no hours of products or keywords.
 */
import type { AdsHour, AdsHourCell, AdsHoursAnswer } from '@nexus/shared/ads-insight'
import prisma from '../../../db.js'
import { marketCurrencyRows } from '../../pim/market-currency.js'
import { currencyOf } from '../places/amazon.js'

const DAY = 86_400_000, ZONE = 'Europe/Rome', WEEKS_BACK = 4
/** The hour of a row as a time in Rome. */
const LOCAL = `((h."date" + make_interval(hours => h."hour")) AT TIME ZONE 'UTC' AT TIME ZONE '${ZONE}')`
const SUMS = `SUM(h."impressions")::bigint AS views, SUM(h."clicks")::bigint AS clicks, SUM(COALESCE(h."orders7d", 0))::bigint AS orders, SUM(h."costMicros")::numeric / 10000.0 AS spend, SUM(COALESCE(h."sales7dCents", 0))::bigint AS sales`
type Sums = { views: bigint; clicks: bigint; orders: bigint; spend: string | number | null; sales: bigint }
const n = (v: unknown): number => { const x = Number(v ?? 0); return Number.isFinite(x) ? x : 0 }
const numbers = (r: Sums) => ({ views: n(r.views), clicks: n(r.clicks), orders: n(r.orders), spendCents: Math.round(n(r.spend)), salesCents: n(r.sales) })
const NONE = { views: 0, clicks: 0, orders: 0, spendCents: 0, salesCents: 0 }
const add = (list: ReadonlyArray<Omit<AdsHour, 'hour'>>) => list.reduce<Required<Omit<AdsHour, 'hour'>>>((a, b) => ({ views: a.views + b.views, clicks: a.clicks + b.clicks, orders: a.orders + b.orders, spendCents: a.spendCents + (b.spendCents ?? 0), salesCents: a.salesCents + (b.salesCents ?? 0) }), { ...NONE })

/** A moment as Rome says it: its day, and its hour. */
export function romeOf(at: Date): { day: string; hour: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value]))
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) }
}
const daysBefore = (day: string, back: number): string => new Date(Date.parse(`${day}T12:00:00Z`) - back * DAY).toISOString().slice(0, 10)
/** "Until the same hour": the hours up to and with this one; the last one of today is still running, so it is not compared. */
export const wholeHours = (through: number | null, now: { hour: number }): number => (through === null ? 0 : through >= now.hour ? now.hour : through + 1)

export async function readHours(q: { market: string; days?: number; now?: Date }): Promise<AdsHoursAnswer> {
  const at = q.now ?? new Date(), rome = romeOf(at), { market } = q, heatDays = Math.max(7, Math.min(180, q.days ?? 60)), same = Array.from({ length: WEEKS_BACK }, (_, i) => daysBefore(rome.day, 7 * (i + 1))), days = [rome.day, ...same]
  const OF = `FROM "AmazonAdsHourlyPerformance" h WHERE h."entityType" = 'CAMPAIGN'`
  const [byHour, heat, camps, markets, currencies, on] = await Promise.all([
    prisma.$queryRawUnsafe<Array<Sums & { day: string; hour: number }>>(`SELECT TO_CHAR(${LOCAL}, 'YYYY-MM-DD') AS day, EXTRACT(HOUR FROM ${LOCAL})::int AS hour, ${SUMS} ${OF} AND h."marketplace" = $1 AND h."date" >= $2::date - 1 AND h."date" <= $3::date AND TO_CHAR(${LOCAL}, 'YYYY-MM-DD') = ANY($4::text[]) GROUP BY 1, 2`, market, same.at(-1), rome.day, days),
    prisma.$queryRawUnsafe<Array<Sums & { weekday: number; hour: number; days: number }>>(`SELECT (EXTRACT(ISODOW FROM ${LOCAL})::int - 1) AS weekday, EXTRACT(HOUR FROM ${LOCAL})::int AS hour, COUNT(DISTINCT ${LOCAL}::date)::int AS days, ${SUMS} ${OF} AND h."marketplace" = $1 AND h."date" >= $2::date - 1 AND ${LOCAL}::date >= $2::date AND ${LOCAL}::date < $3::date GROUP BY 1, 2`, market, daysBefore(rome.day, heatDays), rome.day),
    prisma.$queryRawUnsafe<Array<Sums & { id: string; name: string; budget: string | null }>>(`SELECT c."id", c."name", c."dailyBudget"::text AS budget, ${SUMS} FROM "AmazonAdsHourlyPerformance" h JOIN "Campaign" c ON c."id" = h."localEntityId" WHERE h."entityType" = 'CAMPAIGN' AND h."marketplace" = $1 AND h."date" >= $2::date - 1 AND ${LOCAL}::date = $2::date GROUP BY 1, 2, 3 ORDER BY SUM(h."costMicros") DESC LIMIT 12`, market, rome.day),
    prisma.$queryRawUnsafe<Array<{ market: string; last: string | null; views: bigint; clicks: bigint; hours: number }>>(`SELECT h."marketplace" AS market, TO_CHAR(MAX(${LOCAL}), 'YYYY-MM-DD') AS last, COALESCE(SUM(h."impressions") FILTER (WHERE ${LOCAL}::date = $1::date), 0)::bigint AS views, COALESCE(SUM(h."clicks") FILTER (WHERE ${LOCAL}::date = $1::date), 0)::bigint AS clicks, COUNT(DISTINCT EXTRACT(HOUR FROM ${LOCAL})) FILTER (WHERE ${LOCAL}::date = $1::date)::int AS hours ${OF} GROUP BY 1 ORDER BY 3 DESC, 1`, rome.day),
    marketCurrencyRows('AMAZON'), prisma.campaign.groupBy({ by: ['marketplace'], where: { status: 'ENABLED' }, _count: { _all: true } }),
  ])
  const of = new Map(byHour.map((r) => [`${r.day}|${r.hour}`, numbers(r)])), line = (day: string): AdsHour[] => Array.from({ length: 24 }, (_, hour) => ({ hour, ...(of.get(`${day}|${hour}`) ?? NONE) }))
  const seen = byHour.filter((r) => r.day === rome.day).map((r) => r.hour), throughHour = seen.length ? Math.max(...seen) : null, whole = wholeHours(throughHour, rome), now = line(rome.day), cells = new Map(heat.map((r) => [`${r.weekday}|${r.hour}`, r])), runs = new Set(on.map((o) => o.marketplace))
  return {
    market, currency: currencyOf('AMAZON', market, currencies) ?? 'EUR', today: rome.day, throughHour, now, soFar: add(now.slice(0, whole)), heatDays,
    before: same.filter((d) => byHour.some((r) => r.day === d)).map((day) => { const hours = line(day); return { day, hours, soFar: add(hours.slice(0, whole)), whole: add(hours) } }),
    heat: Array.from({ length: 7 * 24 }, (_, i): AdsHourCell => { const weekday = Math.floor(i / 24), hour = i % 24, r = cells.get(`${weekday}|${hour}`); return { weekday, hour, days: r?.days ?? 0, ...(r ? numbers(r) : NONE) } }),
    campaigns: camps.map((c) => { const s = numbers(c); return { id: c.id, name: c.name, ...s, acosPct: s.salesCents > 0 ? (s.spendCents / s.salesCents) * 100 : null, budgetCents: c.budget === null ? null : Math.round(Number(c.budget) * 100) } }),
    markets: markets.map((m) => ({ market: m.market, views: n(m.views), clicks: n(m.clicks), hours: m.hours, lastDay: m.last, idle: !runs.has(m.market) })),
    budgetDayBegins: romeOf(new Date(`${rome.day}T00:00:00Z`)).hour,
  }
}
