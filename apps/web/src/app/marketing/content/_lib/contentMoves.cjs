/**
 * contentMoves (2026-12-24) — the ONE list of old addresses that lead to Content now, in the one format `next.config.js` can read
 * (precedent: `fulfillment/_area/moves.cjs`). `next.config.js` spreads `contentRedirects()` before its `/w/:workspaceId` copy step,
 * so business addresses move too. Next passes the query of the old address on. Permanent (308).
 * `contentMoves.vitest.test.ts` pins it: the new page is on disk, the old folder is gone.
 */
const CONTENT = '/marketing/content'

const CONTENT_MOVES = [
  // The tiles of the old start page.
  { source: '/marketing', destination: CONTENT },
  // A+ content, Brand Story and Brand kit are tabs of Content; one document opens in its editor.
  { source: '/marketing/aplus', destination: `${CONTENT}/aplus` },
  { source: '/marketing/aplus/:id', destination: `${CONTENT}/aplus?doc=:id` },
  { source: '/marketing/brand-story', destination: `${CONTENT}/brand-story` },
  { source: '/marketing/brand-story/:id', destination: `${CONTENT}/brand-story?doc=:id` },
  { source: '/marketing/brand-kit', destination: `${CONTENT}/brand-kit` },
  { source: '/marketing/brand-kit/:brand', destination: `${CONTENT}/brand-kit?brand=:brand` },
  { source: '/marketing/content/brand-brain', destination: `${CONTENT}/brand-kit` },
  // Image templates are "Make a version" of a photo; storage analytics is the window behind "Storage".
  { source: '/marketing/templates', destination: CONTENT },
  { source: '/marketing/content/analytics', destination: `${CONTENT}?show=storage` },
  { source: '/settings/dam', destination: CONTENT },
  // Rules that never ran a photo job; their list stands in Automations. Photos are published from a product's Images page.
  { source: '/marketing/automation', destination: CONTENT },
  { source: '/marketing/automation/history', destination: CONTENT },
  { source: '/marketing/content/publish', destination: CONTENT },
  // These two never were content: attribute mapping, and the file for Google.
  { source: '/marketing/content/mapping', destination: '/channels/mapping' },
  { source: '/marketing/content/feeds', destination: '/marketing/ads/google' },
]
const contentRedirects = () => CONTENT_MOVES.map(move => ({ ...move, permanent: true }))
module.exports = { CONTENT_MOVES, contentRedirects }
