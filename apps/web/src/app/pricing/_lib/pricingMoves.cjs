/**
 * pricingMoves (2026-12-24) — the ONE list of old addresses that lead to Pricing's three tabs now, in the one format
 * `next.config.js` can read (precedent: `insights/_lib/insightsMoves.cjs`). `next.config.js` spreads `pricingRedirects()` before its
 * `/w/:workspaceId` copy step, so business addresses move too. Next passes the query of the old address on
 * (`?search=` of the old matrix still finds the product). Permanent (308). `pricingMoves.vitest.test.ts` pins it.
 */
const TABS = '/pricing'

const PRICING_MOVES = [
  // Its findings are the chips "Needs action".
  { source: '/pricing/alerts', destination: TABS },
  // Won and lost stand in the table; the other sellers in "Why this price?".
  { source: '/pricing/buybox', destination: `${TABS}?need=LOST` },
  { source: '/pricing/rules', destination: `${TABS}/auto` },
  { source: '/fulfillment/repricing', destination: `${TABS}/auto` },
  { source: '/pricing/promotions', destination: `${TABS}/sales` },
  { source: '/pricing/volume-pricing', destination: `${TABS}/sales?new=more` },
  { source: '/listings/ebay/markdowns', destination: `${TABS}/sales` },
  // The cost stands on the row, where the margin is; a whole column is pasted in Bulk operations.
  { source: '/products/costs', destination: `${TABS}?need=NO_COST` },
]
const pricingRedirects = () => PRICING_MOVES.map(move => ({ ...move, permanent: true }))
module.exports = { PRICING_MOVES, pricingRedirects }
