/**
 * GET /advertising/products/words?id=&market= — the searches of one product in one market of Amazon: our part of what buyers see, click
 * and buy (Amazon's own report, the newest week), and what our ads did with the same word in 30 days. Only from ad groups that hold
 * this product alone: a shared one cannot say for whom a click was.
 */
import type { AdsProductWords } from '@nexus/shared/ads-products'
import prisma from '../../../db.js'
import { productIds, sellable } from '../manager/products.js'
import { read } from '../manager/run.js'
import { key, wordsOf, type Asked, type Paid } from './one-pure.js'
import { familyOf, parts } from './plan.js'

const MOST = 200
export async function productWords(id: string, market: string): Promise<AdsProductWords | null> {
  const f = await familyOf(id); if (!f) return null
  const unread: string[] = [], or = parts(unread), [place, { groups }, own] = await Promise.all([
    prisma.marketplace.findFirst({ where: { channel: 'AMAZON', code: market }, select: { currency: true } }), productIds([f.id]), read<{ asin: string }>(`SELECT DISTINCT asin FROM (SELECT "amazonAsin" AS asin FROM "Product" WHERE id = ANY($1::text[]) UNION SELECT a.asin FROM "AdProductAd" a WHERE a."productId" = ANY($1::text[])) x WHERE asin IS NOT NULL`, [sellable(f)]),
  ])
  const mine = new Set(f.members), ads = groups.length ? await prisma.adProductAd.findMany({ where: { adGroupId: { in: groups }, status: { not: 'ARCHIVED' } }, select: { adGroupId: true, productId: true, asin: true } }) : [], asins = new Set(own.map((o) => o.asin))
  const shared = new Set(ads.filter((a) => (a.productId ? !mine.has(a.productId) : !a.asin || !asins.has(a.asin))).map((a) => a.adGroupId))
  const here = groups.length ? await prisma.adGroup.findMany({ where: { id: { in: groups }, campaign: { marketplace: market } }, select: { id: true, externalAdGroupId: true } }) : [], alone = here.filter((g) => !shared.has(g.id)), external = alone.flatMap((g) => (g.externalAdGroupId ? [g.externalAdGroupId] : []))
  const [asked, paid, keywords] = await Promise.all([
    // The counts of the whole market are the same on each line of a word; ours are added.
    asins.size ? or('Amazon’s search report', read<Asked>(`WITH w AS (SELECT MAX("startDate") AS d FROM "SearchQueryPerformance" WHERE marketplace = $1 AND "reportPeriod" = 'WEEK' AND asin = ANY($2::text[]))
      SELECT s."searchQuery" AS word, MAX(s."startDate")::date::text AS week, MAX(s."searchQueryVolume")::int AS volume, SUM(s."impressionsBrand")::float8 AS seen, MAX(s."impressionsTotal")::float8 AS "seenAll", SUM(s."clicksBrand")::float8 AS clicked, MAX(s."clicksTotal")::float8 AS "clickedAll", SUM(s."purchasesBrand")::float8 AS bought, MAX(s."purchasesTotal")::float8 AS "boughtAll"
        FROM "SearchQueryPerformance" s, w WHERE s.marketplace = $1 AND s."reportPeriod" = 'WEEK' AND s."startDate" = w.d AND s.asin = ANY($2::text[]) GROUP BY 1 ORDER BY MAX(s."searchQueryVolume") DESC LIMIT 1000`, [market, [...asins]])) : [],
    external.length ? or('the searches of the ads', read<Paid>(`SELECT s.query AS word, SUM(COALESCE(s."orders7d", 0))::float8 AS orders, SUM(s.clicks)::float8 AS clicks, ROUND(SUM(s."costMicros") / 10000.0)::float8 AS spend, SUM(COALESCE(s."sales7dCents", 0))::float8 AS sales
        FROM "AmazonAdsSearchTerm" s WHERE s."adGroupId" = ANY($1::text[]) AND s.date >= CURRENT_DATE - 30 GROUP BY 1 HAVING SUM(s.clicks) > 0 ORDER BY 2 DESC, 3 DESC LIMIT 1000`, [external])) : [],
    here.length ? or('its keywords', prisma.adTarget.findMany({ where: { adGroupId: { in: here.map((g) => g.id) }, kind: 'KEYWORD', isNegative: false, status: { not: 'ARCHIVED' } }, select: { expressionValue: true } })) : [],
  ])
  const words = wordsOf(asked ?? [], paid ?? [], new Set((keywords ?? []).map((k) => key(k.expressionValue))))
  return { id: f.id, market, currency: place?.currency ?? 'EUR', week: asked?.[0]?.week ?? null, words: words.slice(0, MOST), total: words.length, sharedGroups: here.length - alone.length, unread }
}
