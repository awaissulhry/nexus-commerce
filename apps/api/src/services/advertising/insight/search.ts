/**
 * Analytics, one search (GET /api/advertising/insight/search): our part in each of twelve weeks, every keyword of ours with exactly these
 * words, what sets its bid and what it sold, and the campaigns that block it. The bid lines are the ones of Rank & share.
 */
import type { AdsSearchAnswer } from '@nexus/shared/ads-insight'
import prisma from '../../../db.js'
import { setByOfKeywords } from '../manager/setters.js'
import { countsOf, part, termKey, weekKey, type CountRow } from '../rank-share/pure.js'
import { readRankTerm } from '../rank-share/read.js'

const DAY = 86_400_000
export async function readSearch(q: { market: string; word: string; week?: string | null; now?: Date }): Promise<AdsSearchAnswer> {
  const now = q.now ?? new Date(), word = termKey(q.word), t = await readRankTerm({ market: q.market, term: word, week: q.week, now }), ids = t.lines.map((l) => l.id), NEVER = '1970-01-01', first = t.weeks[0]?.week ?? NEVER, last = t.weeks.at(-1)?.week ?? NEVER
  const [setBy, sold, rows, blocks] = await Promise.all([
    setByOfKeywords(ids, now),
    prisma.amazonAdsDailyPerformance.groupBy({ by: ['localEntityId'], where: { entityType: 'AD_TARGET', localEntityId: { in: ids }, date: { gte: new Date(+now - 30 * DAY) } }, _sum: { sales7dCents: true } }),
    prisma.searchQueryPerformance.findMany({ where: { marketplace: q.market, reportPeriod: 'WEEK', asin: { not: null }, searchQuery: { equals: word, mode: 'insensitive' }, startDate: { gte: new Date(`${first}T00:00:00Z`), lte: new Date(`${last}T00:00:00Z`) } } }),
    prisma.adTarget.findMany({ where: { isNegative: true, status: 'ENABLED', expressionType: { contains: 'EXACT' }, expressionValue: { equals: word, mode: 'insensitive' }, adGroup: { campaign: { marketplace: q.market, status: 'ENABLED' } } }, select: { adGroup: { select: { campaign: { select: { id: true, name: true } } } } } }),
  ])
  const salesOf = new Map<string | null, number>(sold.map((s) => [s.localEntityId, s._sum.sales7dCents ?? 0]))
  const boughtOf = new Map(t.weeks.map((w) => { const all = w.state === 'broken' ? null : countsOf(rows.filter((r) => weekKey(r.startDate) === w.week) as CountRow[]); return [w.week, all ? part(all.ourOrders, all.orders) : null] }))
  return {
    market: q.market, word,
    weeks: t.weeks.map((w) => ({ week: w.week, state: w.state, seen: w.share, bought: boughtOf.get(w.week) ?? null })),
    lines: t.lines.filter((l) => l.state !== 'archived').map((l) => {
      const salesCents = salesOf.get(l.id) ?? 0
      return { id: l.id, campaign: { id: l.campaignId, name: l.campaign }, group: { id: l.adGroupId, name: l.adGroup }, match: l.match, bidCents: l.normalCents, maxCents: l.maxCents, minCents: l.minCents, state: l.state, open: l.open, setBy: setBy.get(l.id) ?? null, clicks: l.clicks, orders: l.orders, spendCents: l.spendCents, salesCents, acosPct: salesCents > 0 ? (l.spendCents / salesCents) * 100 : null }
    }),
    blockedIn: [...new Map(blocks.map((b) => [b.adGroup.campaign.id, b.adGroup.campaign])).values()].sort((a, b) => a.name.localeCompare(b.name)),
  }
}
