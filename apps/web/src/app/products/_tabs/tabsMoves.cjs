/**
 * tabsMoves (2026-12-24) — the ONE list of old addresses that lead to the tabs of Products and Listings now, in the one format
 * `next.config.js` can read (precedent: `channels/_lib/channelsMoves.cjs`). It is spread before the `/w/:workspaceId` copy step, so
 * business addresses move too. Next passes the query on. Permanent (308). `tabsMoves.vitest.test.ts` pins it.
 */
const UNFINISHED = '/products?view=unfinished', MISSING = '/listings?view=missing'

const TABS_MOVES = [
  // Products › Not finished.
  { source: '/products/drafts', destination: UNFINISHED },
  { source: '/catalog/drafts', destination: UNFINISHED },
  // Products › AI texts.
  { source: '/listings/generate', destination: '/products/texts' },
  // Listings › Not listed yet. Next passes `?marketplace=DE` on: the page opens eBay of that market.
  { source: '/listings/ebay/gaps', destination: MISSING },
  { source: '/products/stranded', destination: MISSING },
  { source: '/inventory/stranded', destination: MISSING },
  // The page that sends for real.
  { source: '/listings/ebay/campaigns', destination: '/marketing/ads/ebay/campaigns' },
  // Editors that crashed or saved nothing: the product studio does it.
  { source: '/products/:id/recover', destination: '/products/:id/edit/studio?tab=activity' },
  { source: '/catalog/:id/edit', destination: '/products/:id/edit/studio' },
  { source: '/catalog/:id/images', destination: '/products/:id/edit/studio?tab=images' },
  // Print sheets, and One product in all markets (the JSON file is its "Download").
  { source: '/products/datasheet', destination: '/products?print=1' },
  { source: '/products/:id/datasheet/print', destination: '/products?print=sheet&ids=:id' },
  { source: '/products/:id/datasheet/export.json', destination: '/listings?product=:id' },
  { source: '/products/:id/datasheet', destination: '/listings?product=:id' },
  // The old FBA page showed our own stock as Amazon's. "Import from eBay" is in Import & export now.
  { source: '/products/fba', destination: '/fulfillment/stock/amazon-fba' },
  { source: '/inventory/fba', destination: '/fulfillment/stock/amazon-fba' },
  // The rules of the listings, each with its "off", its last run and what it did.
  { source: '/products/automation', destination: '/bulk-operations/automation?tab=listings' },
  // Tiles that only repeated the menu: what needs you is on Today.
  { source: '/fulfillment', destination: '/' },
  // An experiment, pages that only repeated others, and a list that always said "No eBay connection".
  { source: '/products/next-gen', destination: '/products' },
  { source: '/products/resolve', destination: '/listings?view=problems' },
  { source: '/inventory/resolve', destination: '/listings?view=problems' },
  { source: '/admin', destination: '/settings/my-account' },
]
const tabsRedirects = () => TABS_MOVES.map((move) => ({ ...move, permanent: true }))
module.exports = { TABS_MOVES, tabsRedirects }
