/**
 * insightsMoves (2026-12-24) — the ONE list of old addresses that lead to Insights' four tabs now (or to the page that does the
 * job), in the one format `next.config.js` can read (precedent: `fulfillment/_area/moves.cjs`). `next.config.js` spreads
 * `insightsRedirects()` before its `/w/:workspaceId` copy step, so business addresses move too. Next passes the query of the old
 * address on; the tabs still read `channels`, `markets` and `window` (`_lib/choice.ts`). Permanent (308).
 * `insightsMoves.vitest.test.ts` pins it: the new page is on disk, the old folder is gone.
 */
const TABS = '/insights'

const INSIGHTS_MOVES = [
  { source: '/insights/fiscal', destination: `${TABS}/tax` },
  // Best and worst, what stands still, stock days: chips and columns of Sales.
  { source: '/insights/products', destination: `${TABS}/sales` },
  // Any grouping, and a view you keep: "Group by" and "Save this view".
  { source: '/insights/builder', destination: `${TABS}/sales` },
  { source: '/insights/scenarios', destination: `${TABS}/profit` },
  // What to look at, the day in short, notes on the days, today: all on Overview.
  { source: '/insights/anomalies', destination: TABS },
  { source: '/insights/brief', destination: TABS },
  { source: '/insights/notebook', destination: TABS },
  { source: '/insights/live', destination: `${TABS}?period=today` },
  // Every tab has its Export.
  { source: '/insights/exports', destination: TABS },
  { source: '/insights/inventory', destination: '/fulfillment/stock/valuation' },
  { source: '/insights/advertising', destination: '/marketing/ads' },
  // The older report pages: each had its own sum of the sales.
  { source: '/dashboard/analytics', destination: TABS },
  { source: '/dashboard/analytics/revenue', destination: `${TABS}/sales` },
  { source: '/dashboard/analytics/channels', destination: `${TABS}/sales?by=channel` },
  { source: '/dashboard/analytics/inventory', destination: '/fulfillment/stock/valuation' },
  { source: '/dashboard/reports', destination: TABS },
  { source: '/dashboard/reports/:reportId', destination: TABS },
  { source: '/reports/business', destination: `${TABS}/sales` },
]
const insightsRedirects = () => INSIGHTS_MOVES.map(move => ({ ...move, permanent: true }))
module.exports = { INSIGHTS_MOVES, insightsRedirects }
