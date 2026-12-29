/**
 * One reading of Amazon's weekly search numbers (SearchQueryPerformance) for every page: how big a search is, and our part of it.
 *
 * A stored row is one search and ONE product of ours. Its `…Total` columns are the whole market of that search ("for all ASINs with the
 * current query", Amazon's schema of the report: totalQueryImpressionCount, totalClickCount, totalCartAddCount, totalPurchaseCount), so
 * they stand again, the same, on the row of each product. Its `…Brand` columns are the counts of that product alone (asin…Count). So
 * the market is counted ONCE for each market, week and search, and ours are added. Adding the market up as well made our part smaller by
 * the number of our products in the search.
 *
 * Only weeks (a month can begin on the same day), and only rows with a product: a brand's own row would count ours twice.
 */
const ROWS = `s."asin" IS NOT NULL AND s."reportPeriod" = 'WEEK'`
const KEY = 's."marketplace", s."startDate", s."searchQuery"'
const STAGES = [['Impressions', 'impressions'], ['Clicks', 'clicks'], ['CartAdds', 'cartAdds'], ['Purchases', 'purchases']] as const

/**
 * SQL: one line for each search of a market and a week: `marketplace, week (date), term, volume, rows`, then for each stage the market
 * (`impressions_market` …) and ours (`impressions_ours` …), and `our_asins`, how many of our products were seen. `where` is about `s`.
 */
export const sqpBySearch = (where = 'TRUE'): string => `
  SELECT s."marketplace" AS marketplace, s."startDate" AS week, s."searchQuery" AS term, MAX(s."searchQueryVolume") AS volume, COUNT(*) AS rows,
    ${STAGES.map(([, col]) => `MAX(s."${col}Total") AS ${col.toLowerCase()}_market, SUM(s."${col}Brand") AS ${col.toLowerCase()}_ours`).join(',\n    ')},
    COUNT(DISTINCT s."asin") FILTER (WHERE s."impressionsBrand" > 0) AS our_asins
  FROM "SearchQueryPerformance" s WHERE ${ROWS} AND ${where} GROUP BY ${KEY}`

/**
 * SQL: the rows of our products as they are, each with the market of its search beside it (`qImpressions` …) and the name of that
 * search, market and week (`qKey`), for a reader that groups them in another way: it adds each key's market once.
 */
export const SQP_ROWS_ONCE = `(SELECT s.*, (s."marketplace" || '|' || s."startDate"::text || '|' || s."searchQuery") AS "qKey", MAX(s."searchQueryVolume") OVER q AS "qVolume",
    ${STAGES.map(([name, col]) => `MAX(s."${col}Total") OVER q AS "q${name}"`).join(', ')}
  FROM "SearchQueryPerformance" s WHERE ${ROWS} WINDOW q AS (PARTITION BY ${KEY}))`
