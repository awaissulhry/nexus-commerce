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
 * Where a number of the code before rises now, the fees that stood there stay beside it (`extra.keywordFeesCents`), so the month limit can
 * say why its sum is higher than yesterday (newlyCounted). A day that this code lets the keywords write has a sign (`extra.keywordsAlone`):
 * when its report on listings comes at last, or has the campaign at last, that is late and not new.
 *
 * The first report on listings of a day can have less than the keywords, when eBay was not ready: then the day is too low until the next
 * night, when the listings are read again. The higher of the two would not be right: Nexus asks for the listings by the day of UTC, and
 * eBay may cut the days of the keywords by the clock of its site, so a day of the keywords can be higher for good, and the month too.
 *
 * Who wrote a day is read from its report (`reportTaskId`). Who ever cleans up old reports must keep the ones of the last days: a day
 * whose report is gone may be written by the keywords again. (`ebay-ads-campaign-day.vitest.test.ts`)
 */
import type { Prisma } from '@nexus/database'
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { storedFxRate } from '../fx-rate.service.js'

const LISTINGS = 'LISTING_PERFORMANCE_REPORT', KEYWORDS = 'KEYWORD_PERFORMANCE_REPORT'

export interface CampaignDay { marketplace: string; fundingModel: string; entityType: string; entityId: string; date: Date }
interface Beside { keywordFeesCents?: number; keywordsAlone?: true }
const beside = (extra: unknown): Beside => (extra && typeof extra === 'object' && !Array.isArray(extra) ? (extra as Beside) : {})
/** What stood here before this rule, when the fees rise from `stood`; null: this code wrote it, and nothing is new. */
const before = (extra: unknown, stood: number): number | null => beside(extra).keywordFeesCents ?? (beside(extra).keywordsAlone ? null : stood)

/** What a report may do with the day of a campaign. Null: nothing, a report on listings wrote it. Else what is written beside the numbers. */
export async function mayWriteDay(key: CampaignDay, reportType: string, adFeesCents: number): Promise<{ extra?: Prisma.InputJsonObject } | null> {
  if (key.fundingModel !== 'COST_PER_CLICK') return {} // General has no report on keywords
  const stood = await prisma.ebayAdsDailyPerformance.findUnique({ where: { marketplace_fundingModel_entityType_entityId_date: workspaceKey(key) }, select: { reportTaskId: true, adFeesCents: true, extra: true } })
  const by = stood?.reportTaskId ? (await prisma.ebayAdsReportTask.findUnique({ where: { id: stood.reportTaskId }, select: { reportType: true } }))?.reportType : null
  // The sign goes on a day that nothing stood on. One that the keywords wrote already keeps what it has: it may be of the code before.
  if (reportType === KEYWORDS) return by === LISTINGS ? null : by === KEYWORDS ? {} : { extra: { ...beside(stood?.extra), keywordsAlone: true } }
  const was = stood && by === KEYWORDS ? before(stood.extra, stood.adFeesCents) : null
  return was !== null && adFeesCents > was ? { extra: { ...beside(stood?.extra), keywordFeesCents: was } } : {}
}

/** The fees of these days that were not in their sum before. */
export const newlyCounted = (days: ReadonlyArray<{ adFeesCents: number; extra: unknown }>): number => days.reduce((n, d) => n + Math.max(0, d.adFeesCents - (beside(d.extra).keywordFeesCents ?? d.adFeesCents)), 0)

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
    const stood = before(extra, was)
    await prisma.ebayAdsDailyPerformance.update({ where: { id }, data: { ...n, ...(stood !== null && n.adFeesCents > stood ? { extra: { ...beside(extra), keywordFeesCents: stood } } : {}) } })
  }
  return rows.length
}
