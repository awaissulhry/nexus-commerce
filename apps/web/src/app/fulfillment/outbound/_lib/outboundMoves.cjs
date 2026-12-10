/**
 * Outbound v2 — pages that move INTO the Outbound area (P1 §2g), in the one format `next.config.js` can read.
 * Precedent: `marketing/ads/rules-automation/_shared/rulesTabRoutes.cjs` (a CommonJS config cannot require a TS module).
 *
 * Every move starts `live: false`: its old page still works and nothing redirects. The unit that builds the new page
 * flips ONLY its own entry to `live: true` in the same PR that deletes the old folder and fixes the hard links to it
 * (U9 FNSKU labels, U10 MCF, U15 Carriers, U16 Routing). Only live entries become redirects, permanent (308).
 * `next.config.js` spreads `outboundRedirects()` before its `/w/:workspaceId` copy step, so business addresses move too.
 * A query on the old address is passed on by Next (FNSKU `?plan=`, `?shipmentId=`).
 *
 * `outboundMoves.vitest.test.ts` pins it: a live move's destination is a page on disk and its source folder is gone;
 * a not-live move's source page still exists; the config holds the plain and the `/w` copies.
 */

const OUTBOUND_ROOT = '/fulfillment/outbound'

/** `{ source, destination, unit, live }`, in P1 §2g order. */
const OUTBOUND_MOVES = [
  { source: '/fulfillment/carriers', destination: `${OUTBOUND_ROOT}/carriers`, unit: 'U15', live: false },
  { source: '/fulfillment/routing-rules', destination: `${OUTBOUND_ROOT}/routing`, unit: 'U16', live: false },
  { source: '/fulfillment/routing-log', destination: `${OUTBOUND_ROOT}/routing?tab=log`, unit: 'U16', live: false },
  { source: '/fulfillment/fnsku-labels', destination: `${OUTBOUND_ROOT}/fba/labels`, unit: 'U9', live: false },
  { source: '/fulfillment/stock/mcf', destination: `${OUTBOUND_ROOT}/mcf`, unit: 'U10', live: false },
]

/** The redirects of the live moves, for `next.config.js`. */
function outboundRedirects() {
  return OUTBOUND_MOVES.filter(move => move.live).map(move => ({ source: move.source, destination: move.destination, permanent: true }))
}

module.exports = { OUTBOUND_ROOT, OUTBOUND_MOVES, outboundRedirects }
