/**
 * Old days of eBay's report on listings that Nexus kept only a part of, to be asked once more.
 *
 * Until a listing in two campaigns was added up (ebay-ads-report-parts.ts), the last row of the report took the place of the others. The
 * four newest days are read again every night anyway; an older one keeps its low numbers unless eBay is asked for it again.
 *
 *   short       its last report had more rows than Nexus kept, and the listings add up to less than their campaigns, whose sums were made
 *               before a row was lost. Where another report wrote a campaign's number, the two cannot be compared, and the lost row decides.
 *   once        after the new read nothing is missing, so the day is never short again. A day that failed twice is left alone.
 *   not given   what eBay refuses, or gives less of than Nexus has: that stands as a failed task with NOT_GIVEN, and is not asked again.
 */
import prisma from '../../db.js'

export interface ShortDay { marketplace: string; fundingModel: string; day: string }
/** How the reason of a task starts when eBay no longer has the day. */
export const NOT_GIVEN = 'eBay no longer gives this day'
/** A day that failed so often is left alone. */
const MOST_TRIES = 2

/** The short days before `before` (YYYY-MM-DD), the newest first. */
export async function shortDays(before: string): Promise<ShortDay[]> {
  const low = ['adFeesCents', 'clicks', 'salesCents', 'impressions', 'soldQty'].map((c) => `l."${c}" < c."${c}"`).join(' OR ')
  const sums = ['adFeesCents', 'clicks', 'salesCents', 'impressions', 'soldQty'].map((c) => `COALESCE(SUM(p."${c}"), 0) AS "${c}"`).join(', ')
  const of = (entity: string) => `FROM "EbayAdsDailyPerformance" p WHERE p."entityType" = '${entity}' AND p.date = t.day AND p."fundingModel" = t.model`
  return prisma.$queryRawUnsafe<ShortDay[]>(`
    SELECT t.market AS marketplace, t.model AS "fundingModel", t.day::text AS day
      FROM (SELECT DISTINCT ON (r.marketplaces[1], r."fundingModel", r."dateFrom") r.id, r.marketplaces[1] AS market, r."fundingModel" AS model, r."dateFrom" AS day, r."rowsIngested" AS rows, r."createdAt" AS asked
              FROM "EbayAdsReportTask" r WHERE r."reportType" = 'LISTING_PERFORMANCE_REPORT' AND r.status = 'INGESTED' AND r."dateFrom" = r."dateTo" AND r."dateFrom" < $1::date AND CARDINALITY(r.marketplaces) > 0
             ORDER BY r.marketplaces[1], r."fundingModel", r."dateFrom", r."ingestedAt" DESC NULLS LAST, r.id DESC) t
      JOIN LATERAL (SELECT COALESCE(SUM(CASE WHEN jsonb_typeof(p.extra -> 'by') = 'array' THEN jsonb_array_length(p.extra -> 'by') ELSE 1 END), 0) AS rows ${of('LISTING')} AND p."reportTaskId" = t.id) kept ON kept.rows < t.rows
      JOIN LATERAL (SELECT ${sums} ${of('LISTING')} AND p.marketplace = t.market) l ON true
      JOIN LATERAL (SELECT ${sums}, COUNT(*) FILTER (WHERE p."reportTaskId" IS DISTINCT FROM t.id) AS others ${of('CAMPAIGN')} AND p.marketplace = t.market) c ON c.others > 0 OR ${low}
     WHERE (SELECT COUNT(*) FILTER (WHERE a.status IN ('PENDING', 'IN_PROGRESS', 'SUCCESS') OR a."failureReason" LIKE $2) = 0 AND COUNT(*) FILTER (WHERE a.status IN ('FAILED', 'EXPIRED') AND a."createdAt" > t.asked) < ${MOST_TRIES}
              FROM "EbayAdsReportTask" a WHERE a."reportType" = 'LISTING_PERFORMANCE_REPORT' AND a."fundingModel" = t.model AND a."dateFrom" = t.day AND a."dateTo" = t.day AND a.marketplaces[1] = t.market)
     ORDER BY t.day DESC, t.market, t.model`, before, `${NOT_GIVEN}%`)
}
