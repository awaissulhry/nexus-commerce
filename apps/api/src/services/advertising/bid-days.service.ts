/**
 * Bid page — the days behind two pictures. Reads only.
 *
 *   bidDays        one keyword: its bid (the night floor and its give-back left out, as on the list) and its clicks, by day
 *   bidRuleDays    one rule, or the brain: how many bids it changed and what the ads of those keywords cost out of their
 *                  sales, by day. A day without a sale has no ACoS (null), never 0.
 *
 * Another business's keyword or rule is not found (the workspace-scoped client).
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { microsToCents } from '../ads-core/metrics-math.js'
import { normalBidCents } from './normal-bid.js'
import { collapseBidChanges, sparkOf } from './bid-owner.js'
import { loadChanges } from './bid-rows.service.js'
import { BRAIN_ROW_ID, ruleActors } from './bid-rules/read.js'
import { changesBids } from './bid-rules/pure.js'
import { BRAIN_ACTOR } from './bid-brain/live.js'

const DAY = 86_400_000
const dayKey = (d: Date) => d.toISOString().slice(0, 10)
const daysBack = (now: Date, days: number) => Array.from({ length: days }, (_, i) => dayKey(new Date(now.getTime() - (days - 1 - i) * DAY)))
/** The first day of the window, as the report's day column stores it (midnight, UTC). */
const firstDay = (now: Date, days: number) => new Date(`${daysBack(now, days)[0]}T00:00:00Z`)

type NotFound = { ok: false; status: 404; error: string }

export interface BidDay { day: string; bidCents: number; clicks: number }
export async function bidDays(targetId: string, days: number, now: Date = new Date()): Promise<{ ok: true; days: BidDay[] } | NotFound> {
  const target = await prisma.adTarget.findFirst({ where: { id: targetId }, select: { id: true, bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true } })
  if (!target) return { ok: false, status: 404, error: `No keyword ${targetId} in this business.` }
  const [changes, perf] = await Promise.all([
    loadChanges([targetId], now),
    prisma.amazonAdsDailyPerformance.groupBy({ by: ['date'], where: { entityType: 'AD_TARGET', localEntityId: targetId, date: { gte: firstDay(now, days) } }, _sum: { clicks: true } }),
  ])
  const { net } = collapseBidChanges(changes.byTarget.get(targetId) ?? [])
  const bids = sparkOf(net, normalBidCents(target), now, days)
  const clicks = new Map(perf.map((p) => [dayKey(p.date), p._sum.clicks ?? 0]))
  return { ok: true, days: daysBack(now, days).map((day, i) => ({ day, bidCents: bids[i]!, clicks: clicks.get(day) ?? 0 })) }
}

export interface BidRuleDay { day: string; changes: number; acosPct: number | null }
export async function bidRuleDays(id: string, days: number, market: string | null, now: Date = new Date()): Promise<{ ok: true; days: BidRuleDay[]; keywords: number } | NotFound> {
  const brain = id === BRAIN_ROW_ID
  if (!brain) {
    const rule = await prisma.automationRule.findUnique({ where: { id }, select: { actions: true } })
    if (!rule || !changesBids(rule.actions)) return { ok: false, status: 404, error: `No bid rule ${id} in this business.` }
  }
  const from = firstDay(now, days)
  const inMarket = market ? Prisma.sql`JOIN "AdTarget" t ON t.id = l."entityId" JOIN "AdGroup" g ON g.id = t."adGroupId" JOIN "Campaign" c ON c.id = g."campaignId" AND c.marketplace = ${market}` : Prisma.empty
  const changed = await prisma.$queryRaw<Array<{ targetId: string; day: string; n: number }>>(Prisma.sql`
    SELECT l."entityId" AS "targetId", to_char(l."createdAt", 'YYYY-MM-DD') AS day, count(*)::int AS n
      FROM "AdvertisingActionLog" l ${inMarket}
     WHERE l."entityType" = 'AD_TARGET' AND l."userId" = ANY(${brain ? [BRAIN_ACTOR] : ruleActors(id)}::text[]) AND l."createdAt" >= ${from}
       AND COALESCE(l."amazonResponseStatus", '') NOT IN ('FAILED', 'SKIPPED', 'CANCELLED', 'SUPERSEDED') AND l."rolledBackAt" IS NULL
     GROUP BY 1, 2`)
  const targets = [...new Set(changed.map((c) => c.targetId))]
  const perf = targets.length ? await prisma.amazonAdsDailyPerformance.groupBy({ by: ['date'], where: { entityType: 'AD_TARGET', localEntityId: { in: targets }, date: { gte: from } }, _sum: { costMicros: true, sales7dCents: true } }) : []
  const byDay = new Map(perf.map((p) => [dayKey(p.date), p._sum]))
  const count = new Map<string, number>()
  for (const c of changed) count.set(c.day, (count.get(c.day) ?? 0) + c.n)
  return {
    ok: true, keywords: targets.length,
    days: daysBack(now, days).map((day) => { const p = byDay.get(day), sales = p?.sales7dCents ?? 0; return { day, changes: count.get(day) ?? 0, acosPct: sales > 0 ? Math.round((microsToCents(p!.costMicros) / sales) * 1000) / 10 : null } }),
  }
}
