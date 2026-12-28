/**
 * ordersMoves (2026-12-24) — the ONE list of old addresses that lead to Orders (Needs you, All orders, Buyers) and to Today now, in
 * the one format `next.config.js` can read (precedent: `insights/_lib/insightsMoves.cjs`). It is spread before the `/w/:workspaceId`
 * copy step, so business addresses move too, and Next passes the query of the old address on. `allQuery.ts` (`readState`) turns the
 * words of the older list ("status", "lens", "fulfillment") into the new ones, so a kept link shows the same orders.
 * `ordersMoves.vitest.test.ts` pins it.
 */
const ALL = '/orders/all', BUYERS = '/orders/buyers'

/** The words only the older list had: with one of them `/orders` means "the list", not "what waits". */
const LIST_WORDS = ['status', 'noInvoice', 'showDeleted', 'deleted', 'lens', 'list', 'fulfillment', 'dateRange', 'dateFrom', 'dateTo', 'channel', 'marketplace', 'customerEmail', 'awaitingPrice', 'orderType', 'hasReturn', 'hasRefund', 'reviewStatus', 'reviewEligible', 'search', 'sortBy', 'tags', 'page']

const ORDERS_MOVES = [
  ...LIST_WORDS.map((key) => ({ source: '/orders', has: [{ type: 'query', key }], destination: ALL })),
  // The page of one order is the order window over the list; its old tabs keep their names (`orderTabs.ts`).
  { source: '/orders/:id((?!all$|buyers$)[^/]+)', has: [{ type: 'query', key: 'tab', value: '(?<tab>.+)' }], destination: `${ALL}?order=:id&section=:tab` },
  { source: '/orders/:id((?!all$|buyers$)[^/]+)', destination: `${ALL}?order=:id` },
  { source: '/customers', destination: BUYERS },
  { source: '/customers/risk-queue', destination: `${BUYERS}?view=check` },
  { source: '/customers/analytics', destination: '/insights/customers' },
  // The groups for ads and campaigns stay where they are (`/customers/segments`).
  { source: '/customers/:id((?!segments$|risk-queue$|analytics$)[^/]+)', destination: `${BUYERS}?buyer=:id` },
  { source: '/dashboard', destination: '/' },
  { source: '/dashboard/overview', destination: '/' },
  // A second grid of products and channels: the product sheet and Listings do its work.
  { source: '/command-matrix', destination: '/listings' },
]
const ordersRedirects = () => ORDERS_MOVES.map((move) => ({ ...move, permanent: true }))
module.exports = { ORDERS_MOVES, ordersRedirects }
