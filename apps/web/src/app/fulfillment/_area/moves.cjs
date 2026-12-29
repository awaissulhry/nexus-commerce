/**
 * fulfillmentMoves (ISR v2 W0-5; absorbs Outbound v2's outboundMoves) — the ONE list of pages that move into a
 * fulfillment area (Outbound, Inbound, Stock, Replenishment), in the one format `next.config.js` can read. Outbound's
 * rows (P1 §2g) stay as they are; each ISR page adds its own rows (owner: lane S, NEED).
 * Precedent: `marketing/ads/rules-automation/_shared/rulesTabRoutes.cjs` (a CommonJS config cannot require a TS module).
 *
 * Every move starts `live: false`: its old page still works and nothing redirects. The unit that builds the new page
 * flips ONLY its own entry to `live: true` in the same PR that deletes the old folder and fixes the hard links to it
 * (U9 FNSKU labels, U10 MCF, U15 Carriers, U16 Routing). Only live entries become redirects, permanent (308).
 * `next.config.js` spreads `fulfillmentRedirects()` before its `/w/:workspaceId` copy step, so business addresses move too.
 * A query on the old address is passed on by Next (FNSKU `?plan=`, `?shipmentId=`).
 *
 * `moves.vitest.test.ts` pins it: a live move's destination is a page on disk and its source folder is gone;
 * a not-live move's source page still exists; the config holds the plain and the `/w` copies.
 */

const OUTBOUND_ROOT = '/fulfillment/outbound'

/** `{ source, destination, unit, live }`, in P1 §2g order. */
const FULFILLMENT_MOVES = [
  { source: '/fulfillment/carriers', destination: `${OUTBOUND_ROOT}/carriers`, unit: 'U15', live: true },
  { source: '/fulfillment/routing-rules', destination: `${OUTBOUND_ROOT}/routing`, unit: 'U16', live: true },
  { source: '/fulfillment/routing-log', destination: `${OUTBOUND_ROOT}/routing?tab=log`, unit: 'U16', live: true },
  { source: '/fulfillment/fnsku-labels', destination: `${OUTBOUND_ROOT}/fba/labels`, unit: 'U9', live: true },
  { source: '/fulfillment/stock/mcf', destination: `${OUTBOUND_ROOT}/mcf`, unit: 'U10', live: true },
  // ISR v2 Stock (P2 §3b): the old Reservations tab is Stock › Reserved (ST-5). Flips live with the old folder's removal.
  { source: '/fulfillment/stock/reservations', destination: '/fulfillment/stock/reserved', unit: 'ST-5', live: true },
  // ST-18a: the other rebuilt Stock pages. Each flips live in ST-18b, the one branch that deletes the old folders.
  { source: '/fulfillment/stock/cycle-count', destination: '/fulfillment/stock/counts', unit: 'ST-8', live: true },
  { source: '/fulfillment/stock/cycle-count/:id', destination: '/fulfillment/stock/counts/:id', unit: 'ST-8', live: true },
  { source: '/fulfillment/stock/recalls', destination: '/fulfillment/stock/lots?view=recalls', unit: 'ST-9', live: true },
  { source: '/fulfillment/stock/recalls/:id', destination: '/fulfillment/stock/lots?view=recalls&recall=:id', unit: 'ST-9', live: true },
  { source: '/fulfillment/stock/fba-pan-eu', destination: '/fulfillment/stock/amazon-fba?view=centres', unit: 'ST-10', live: true },
  { source: '/fulfillment/stock/analytics', destination: '/fulfillment/stock/valuation', unit: 'ST-11', live: true },
  { source: '/fulfillment/stock/stockouts', destination: '/fulfillment/stock/insights', unit: 'ST-12', live: true },
  { source: '/fulfillment/stock/shopify-locations', destination: '/fulfillment/stock/locations?view=shopify', unit: 'ST-17', live: true },
  // ISR v2 Stock sync (ST-15): the old control tower and drift pages are tabs of Stock sync. Live with their removal
  // (R cut-over, Owner yes). /sync-control/history keeps its own page.tsx, which already redirects to ?tab=history.
  { source: '/fulfillment/stock/control-tower', destination: '/fulfillment/stock/sync-control?tab=push', unit: 'ST-15', live: true },
  { source: '/fulfillment/stock/channel-drift', destination: '/fulfillment/stock/sync-control?tab=drift', unit: 'ST-15', live: true },
  { source: '/fulfillment/stock/pool-drift', destination: '/fulfillment/stock/sync-control?tab=drift&part=pool', unit: 'ST-15', live: true },
  // ISR v2 Inbound (IN-15): the old QC queue, per-shipment receive and v2 pages. Live in the SAME merge as their deletes.
  { source: '/fulfillment/inbound/qc-queue', destination: '/fulfillment/inbound/qc', unit: 'IN-15', live: true },
  { source: '/fulfillment/inbound/:id/receive', destination: '/fulfillment/inbound/receive?shipment=:id', unit: 'IN-15', live: true },
  { source: '/fulfillment/inbound/v2', destination: '/fulfillment/outbound/fba', unit: 'IN-15', live: true },
  // Buying (2026-12-24): purchase orders, suppliers and new products live in Replenishment. The new pages also read the old
  // pages' query keys (?status=, ?lateOnly=, ?create=, ?deleted=, ?view=in-house). The exact address stands before `:id`.
  { source: '/fulfillment/purchase-orders', destination: '/fulfillment/replenishment/purchase-orders', unit: 'BUY-4', live: true },
  { source: '/fulfillment/purchase-orders/templates', destination: '/fulfillment/replenishment/purchase-orders?view=repeat', unit: 'BUY-4', live: true },
  { source: '/fulfillment/purchase-orders/:id', destination: '/fulfillment/replenishment/purchase-orders?view=all&po=:id', unit: 'BUY-4', live: true },
  { source: '/fulfillment/suppliers', destination: '/fulfillment/replenishment/suppliers?view=all', unit: 'BUY-4', live: true },
  { source: '/fulfillment/suppliers/development', destination: '/fulfillment/replenishment/suppliers?view=new', unit: 'BUY-4', live: true },
  { source: '/fulfillment/suppliers/development/:id', destination: '/fulfillment/replenishment/suppliers?view=new&project=:id', unit: 'BUY-4', live: true },
  { source: '/fulfillment/replenishment/by-supplier', destination: '/fulfillment/replenishment/suppliers', unit: 'BUY-4', live: true },
]

/** The redirects of the live moves, for `next.config.js`. */
function fulfillmentRedirects() {
  return FULFILLMENT_MOVES.filter(move => move.live).map(move => ({ source: move.source, destination: move.destination, permanent: true }))
}

module.exports = { FULFILLMENT_MOVES, fulfillmentRedirects }
