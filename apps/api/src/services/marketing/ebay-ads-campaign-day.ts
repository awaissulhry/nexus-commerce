/**
 * The day of a Priority campaign, that two reports of eBay write: the one on listings and the one on keywords.
 *
 * The listings are the whole: every click is on a listing. A click without a keyword is not in the sum of the keywords, and a Smart
 * campaign has no keywords at all. The report that came last used to win, so the month limit could miss fees. Now:
 *
 *   listings   always write the day, also when they are read again, and also when the number gets lower: eBay corrected it.
 *   keywords   write it only while no report on listings has: a day that eBay gave none for, or gives later.
 *   old days   that the keywords wrote last rise to what their listings say (countAllFees). The rows are here: nothing is asked at eBay.
 *
 * Where the number rose, the fees that stood there before stay beside it (`extra.keywordFeesCents`), so the month limit can say why its sum
 * is higher than yesterday (newlyCounted). (`ebay-ads-campaign-day.vitest.test.ts`)
 */
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { storedFxRate } from '../fx-rate.service.js'

const LISTINGS = 'LISTING_PERFORMANCE_REPORT', KEYWORDS = 'KEYWORD_PERFORMANCE_REPORT'
/** Both reports of one night come within this time. A number that stood longer was read by people and by the month limit. */
const ONE_NIGHT_MS = 6 * 3_600_000

export interface CampaignDay { marketplace: string; fundingModel: string; entityType: string; entityId: string; date: Date }
const before = (extra: unknown): number | null => { const v = (extra as { keywordFeesCents?: unknown } | null)?.keywordFeesCents; return typeof v === 'number' ? v : null }

/** What a report may do with the day of a campaign. Null: nothing, a report on listings wrote it. Else what is written beside the numbers. */
export async function mayWriteDay(key: CampaignDay, reportType: string, adFeesCents: number, now: Date): Promise<{ extra?: { keywordFeesCents: number } } | null> {
  if (key.fundingModel !== 'COST_PER_CLICK') return {} // General has no report on keywords
  const stood = await prisma.ebayAdsDailyPerformance.findUnique({ where: { marketplace_fundingModel_entityType_entityId_date: workspaceKey(key) }, select: { reportTaskId: true, reportedAt: true, adFeesCents: true, extra: true } })
  const by = stood?.reportTaskId ? (await prisma.ebayAdsReportTask.findUnique({ where: { id: stood.reportTaskId }, select: { reportType: true } }))?.reportType : null
  if (reportType === KEYWORDS) return by === LISTINGS ? null : {}
  if (by !== KEYWORDS || !stood?.reportedAt || now.getTime() - stood.reportedAt.getTime() < ONE_NIGHT_MS) return {}
  const was = before(stood.extra) ?? stood.adFeesCents
  return adFeesCents > was ? { extra: { keywordFeesCents: was } } : {}
}

/** The fees of these days that were not in their sum before. */
export const newlyCounted = (days: ReadonlyArray<{ adFeesCents: number; extra: unknown }>): number => days.reduce((n, d) => n + Math.max(0, d.adFeesCents - (before(d.extra) ?? d.adFeesCents)), 0)

interface Raised { id: string; entityId: string; day: string; currency: string; was: number; extra: unknown; impressions: number; clicks: number; adFeesCents: number; salesCents: number; soldQty: number }
const COUNTS = ['impressions', 'clicks', 'adFeesCents', 'salesCents', 'soldQty']
/**
 * Every day that the keywords wrote last, raised to what the rows of its listings say. Each number by itself and never down: a listing that
 * stands in two campaigns may have kept the row of one only, so the sum of the rows can be too low. It is never too high: only the rows of
 * the newest reading of that day count (one reading writes all its rows with one time), because the row of a listing that eBay took out of
 * the day later still stands. A day stays "written by the keywords": a report on listings is still welcome there. Finds nothing when all is
 * right. Returns how many days rose.
 */
export async function countAllFees(): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Raised[]>(`
    SELECT c.id, c."entityId", c.date::text AS day, c.currency, c."adFeesCents" AS was, c.extra, ${COUNTS.map((n) => `GREATEST(c."${n}", l."${n}")::int AS "${n}"`).join(', ')}
      FROM "EbayAdsDailyPerformance" c
      JOIN "EbayAdsReportTask" k ON k.id = c."reportTaskId" AND k."reportType" = '${KEYWORDS}'
      JOIN LATERAL (
        SELECT ${COUNTS.map((n) => `COALESCE(SUM((b.part ->> '${n}')::int), 0) AS "${n}"`).join(', ')}
          FROM "EbayAdsDailyPerformance" p
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p.extra -> 'by') = 'array' THEN p.extra -> 'by' ELSE jsonb_build_array(to_jsonb(p) || jsonb_build_object('campaign_id', p.extra ->> 'campaign_id')) END) b(part)
         WHERE p."workspaceId" = c."workspaceId" AND p."entityType" = 'LISTING' AND p.date = c.date AND p."fundingModel" = c."fundingModel" AND p.marketplace = c.marketplace AND b.part ->> 'campaign_id' = c."entityId"
           AND p."reportedAt" = (SELECT MAX(q."reportedAt") FROM "EbayAdsDailyPerformance" q WHERE q."workspaceId" = c."workspaceId" AND q."entityType" = 'LISTING' AND q.date = c.date AND q."fundingModel" = c."fundingModel" AND q.marketplace = c.marketplace)
      ) l ON ${COUNTS.map((n) => `l."${n}" > c."${n}"`).join(' OR ')}
     WHERE c."entityType" = 'CAMPAIGN'
     ORDER BY c.date DESC, c.id`)
  for (const { id, entityId, day, currency, was, extra, ...n } of rows) {
    const date = new Date(`${day}T00:00:00Z`), perEuro = await storedFxRate(prisma, 'EUR', currency, date)
    // The sum of all shops first: when this stops halfway, the day itself is still low and is found again.
    await prisma.campaignMetric.updateMany({ where: { channel: 'EBAY', entityType: 'CAMPAIGN', entityId, date }, data: { impressions: n.impressions, clicks: n.clicks, costMicros: BigInt(n.adFeesCents) * 10_000n, costEurCents: perEuro ? BigInt(Math.round(n.adFeesCents / perEuro)) : null, sales7dCents: n.salesCents } })
    await prisma.ebayAdsDailyPerformance.update({ where: { id }, data: { ...n, ...(n.adFeesCents > was ? { extra: { keywordFeesCents: Math.min(was, before(extra) ?? was) } } : {}) } })
  }
  return rows.length
}
