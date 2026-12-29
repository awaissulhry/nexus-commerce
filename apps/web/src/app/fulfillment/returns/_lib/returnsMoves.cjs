/**
 * returnsMoves (2026-12-24) — the ONE list of old addresses of Returns and where they lead now, in the one format `next.config.js` can
 * read (precedent: `orders/_lib/ordersMoves.cjs`). It is spread before the `/w/:workspaceId` copy step, so business addresses move too,
 * and Next passes the query of the old address on: `allQuery.ts` (`readState`) turns the words of the older list ("status", "queue",
 * "q") into the new ones. `?drawer=` and `?new=1&orderId=` stay on To do: the window host and the question read them there.
 * `returnsMoves.vitest.test.ts` pins it.
 */
const ROOT = '/fulfillment/returns', ALL = `${ROOT}/all`

/** The words only the older list had: with one of them the root means "the list", not "what waits". */
const LIST_WORDS = ['q', 'status', 'queue', 'channel', 'tab', 'sortBy', 'page', 'pageSize']

const RETURNS_MOVES = [
  ...LIST_WORDS.map((key) => ({ source: ROOT, has: [{ type: 'query', key }], destination: ALL })),
  // The page for one parcel is the station with that return on the table.
  { source: `${ROOT}/:id/inspect`, destination: `${ROOT}/scan?id=:id` },
  { source: `${ROOT}/analytics`, destination: `${ROOT}/why` },
  { source: `${ROOT}/automation`, destination: `${ROOT}/rules` },
  { source: `${ROOT}/policies`, destination: `${ROOT}/rules` },
]
const returnsRedirects = () => RETURNS_MOVES.map((move) => ({ ...move, permanent: true }))
module.exports = { RETURNS_MOVES, returnsRedirects }
