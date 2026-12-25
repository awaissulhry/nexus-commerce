/**
 * GET /advertising/today/weeks, /week — the week in short, for both shops. The numbers of the money come from the same read as the
 * bar "Where" (/advertising/places/summary: the page asks it); here stands what Nexus did and what is open: the builder of the weekly
 * letter (ads-weekly-digest.service.ts) for any finished week, what eBay's own count of that week kept, the products that went up and
 * down, and what the judge said.
 */
import type { AdsTodayHelp, AdsTodayWeek } from '@nexus/shared/ads-today'
import prisma from '../../../db.js'
import { digestWeek, digestWindow, getWeeklyDigest } from '../ads-weekly-digest.service.js'
import { read } from '../manager/run.js'
import { helpOf } from './kinds.js'
import { peopleOf } from './people.js'
import { placesOf } from './places.js'

const DAY = 86_400_000, WEEKS = 12
const ymd = (d: Date) => d.toISOString().slice(0, 10)
export const weekKey = (monday: string) => `week:${monday}`

export async function weeksOf(now = new Date()): Promise<{ weeks: AdsTodayWeek[] }> {
  const last = digestWindow('previous', now).from, mondays = Array.from({ length: WEEKS }, (_, i) => new Date(last.getTime() - i * 7 * DAY)), oldest = mondays.at(-1)!
  const [days, ebay, reads] = await Promise.all([
    read<{ monday: Date }>(`SELECT DISTINCT date_trunc('week', p.date)::date AS monday FROM "AmazonAdsDailyPerformance" p WHERE p."entityType" = 'CAMPAIGN' AND p.date >= $1`, [oldest]),
    prisma.ebayAdsDigest.findMany({ where: { weekStart: { gte: new Date(oldest.getTime() - DAY) } }, select: { id: true, weekStart: true, reviewedAt: true } }), prisma.adsAlertMark.findMany({ where: { state: 'read', key: { startsWith: 'week:' } }, select: { key: true, markedAt: true } }),
  ])
  const counted = new Set(days.map((d) => ymd(d.monday))), read_ = new Map(reads.map((r) => [r.key, r.markedAt]))
  return { weeks: mondays.map((m): AdsTodayWeek => {
    const monday = ymd(m), e = ebay.find((x) => Math.abs(x.weekStart.getTime() - m.getTime()) < 2 * DAY), at = read_.get(weekKey(monday)) ?? e?.reviewedAt ?? null
    return { monday, sunday: ymd(new Date(m.getTime() + 6 * DAY)), amazon: counted.has(monday) ? 'counted' : 'not_counted', ebay: e ? { id: e.id } : null, readAt: at?.toISOString() ?? null }
  }) }
}

export interface WeekMove { id: string; name: string; sales: number; before: number; currency: string | null }
/** Pure: the products whose ad sales moved most, up and down; a small one that doubled is no news. */
export function movesOf(rows: readonly WeekMove[], most = 3): { up: WeekMove[]; down: WeekMove[] } {
  const big = rows.filter((r) => Math.max(r.sales, r.before) >= 2000 && r.sales !== r.before).sort((a, b) => b.sales - b.before - (a.sales - a.before))
  return { up: big.filter((r) => r.sales > r.before).slice(0, most), down: big.filter((r) => r.sales < r.before).reverse().slice(0, most) }
}
export async function weekOf(monday: string, now = new Date()) {
  const win = digestWeek(monday, now), before = new Date(win.from.getTime() - 7 * DAY), to = new Date(win.from.getTime() + 7 * DAY)
  const [digest, sums, ebay, judged, open] = await Promise.all([
    getWeeklyDigest({ monday }, now),
    read<{ id: string; name: string; currency: string | null; cost: bigint; sales: bigint; orders: number; before: bigint }>(`SELECT c.id, c.name, c."dailyBudgetCurrency" AS currency, COALESCE(SUM(p."costMicros") FILTER (WHERE p.date >= $1), 0)::bigint AS cost, COALESCE(SUM(p."sales7dCents") FILTER (WHERE p.date >= $1), 0)::bigint AS sales, COALESCE(SUM(p."orders7d") FILTER (WHERE p.date >= $1), 0)::int AS orders, COALESCE(SUM(p."sales7dCents") FILTER (WHERE p.date < $1), 0)::bigint AS before
      FROM "AmazonAdsDailyPerformance" p JOIN "Campaign" c ON c.id = p."localEntityId" WHERE p."entityType" = 'CAMPAIGN' AND p.date >= $2 AND p.date < $3 AND COALESCE(p."reportRunId", '') <> 'ams-stream' GROUP BY c.id`, [win.from, before, to]),
    prisma.ebayAdsDigest.findFirst({ where: { weekStart: { gte: new Date(win.from.getTime() - DAY), lte: new Date(win.from.getTime() + DAY) } } }), prisma.adsAutoUndoJudgement.groupBy({ by: ['verdict', 'outcome'], where: { final: true, judgedAt: { gte: win.from, lt: to } }, _count: { _all: true } }),
    prisma.ebayListingEconomics.count({ where: { dataStatus: 'MISSING_COGS' } }),
  ])
  const places = await placesOf({ amazon: sums.map((s) => s.id) }), by = new Map<string, WeekMove>()
  for (const s of sums) { const p = places.amazon(s.id).product; if (!p) continue; const k = `${p.id}|${s.currency}`, x = by.get(k) ?? { id: p.id, name: p.name, sales: 0, before: 0, currency: s.currency }; x.sales += Number(s.sales); x.before += Number(s.before); by.set(k, x) }
  const judge: Record<AdsTodayHelp, number> = { better: 0, same: 0, worse: 0, few: 0 }
  for (const j of judged) { const h = helpOf(j); if (h) judge[h] += j._count._all }
  const top = sums.map((s) => ({ id: s.id, name: s.name, currency: s.currency, spendCents: Math.round(Number(s.cost) / 10_000), salesCents: Number(s.sales), orders: s.orders })).filter((s) => s.spendCents > 0).sort((a, b) => b.spendCents - a.spendCents).slice(0, 6)
  const mark = await prisma.adsAlertMark.findFirst({ where: { key: weekKey(monday), state: 'read' }, select: { markedAt: true, markedBy: true } }), person = await peopleOf([mark?.markedBy])
  return { monday, digest, moves: movesOf([...by.values()]), top, judge, ebay: ebay ? { id: ebay.id, payload: ebay.payload, readAt: ebay.reviewedAt?.toISOString() ?? null } : null, missingCosts: open, readAt: (mark?.markedAt ?? ebay?.reviewedAt)?.toISOString() ?? null, readBy: person(mark?.markedBy) }
}
