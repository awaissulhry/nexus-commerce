/**
 * channelsMoves (2026-12-24) — the ONE list of old addresses that lead to Channels and to Settings now, in the one format
 * `next.config.js` can read (precedent: `marketing/content/_lib/contentMoves.cjs`). It is spread before the `/w/:workspaceId` copy
 * step, so business addresses move too. Next passes the query on; Activity understands the old filter names. Permanent (308).
 *
 * 🔴 `/settings/channels/ebay-callback` never moves: it is the address eBay sends a person back to after the sign-in.
 */
const ACTIVITY = '/channels/activity', HISTORY = '/settings/history', MAPPING = '/channels/mapping'
const tab = (value) => [{ type: 'query', key: 'tab', value }]

const CHANNELS_MOVES = [
  // Sync Logs and its seven pages, and the two health pages.
  { source: '/sync-logs', destination: '/channels' },
  { source: '/sync-logs/api-calls', destination: `${ACTIVITY}?kind=call` },
  { source: '/sync-logs/errors', destination: `${ACTIVITY}?kind=errors` },
  { source: '/sync-logs/webhooks', destination: `${ACTIVITY}?kind=incoming` },
  { source: '/sync-logs/live', destination: `${ACTIVITY}?kind=live` },
  { source: '/sync-logs/outbound-queue', destination: `${ACTIVITY}?kind=push` },
  { source: '/sync-logs/alerts', destination: '/settings/alerts' },
  { source: '/sync-logs/events', destination: `${HISTORY}?tab=product` },
  { source: '/dashboard/health', destination: `${ACTIVITY}?kind=job` },
  { source: '/dashboard/sync', destination: '/channels' },
  { source: '/performance/health', destination: '/channels' },
  // The inbox of problems: they stand on each channel now; what buyers write stands in Messages.
  { source: '/inbox', destination: '/channels' },
  // Connections. A link that names a tab or a channel opens the same thing.
  { source: '/settings/channels', has: tab('connect'), destination: '/channels?connect=1' },
  { source: '/settings/channels', has: tab('ingress'), destination: `${ACTIVITY}?kind=incoming` },
  { source: '/settings/channels', destination: '/channels' },
  { source: '/settings/channels/:type((?!ebay-callback).*)', destination: '/channels?type=:type&part=connection' },
  // Field mapping.
  { source: '/settings/mappings', destination: MAPPING },
  { source: '/settings/mappings/:path*', destination: MAPPING },
  { source: '/channels/ebay/description-themes', destination: `${MAPPING}?view=look` },
  { source: '/channels/ebay/variation-order-rules', destination: `${MAPPING}?view=look&part=order` },
  // Two logs and the recycle bin are one page.
  // A link to the log of one product keeps the product, and all its days.
  { source: '/audit-log', has: [{ type: 'query', key: 'entityType', value: 'Product' }, { type: 'query', key: 'entityId', value: '(?<thing>.+)' }], destination: `${HISTORY}?product=:thing&days=all` },
  { source: '/audit-log', destination: HISTORY },
  { source: '/settings/audit', destination: `${HISTORY}?tab=settings` },
  { source: '/admin/recycle-bin', destination: `${HISTORY}?tab=deleted` },
  // Settings opens on "My account"; Business and Company & fiscal are one form.
  { source: '/settings', destination: '/settings/my-account' },
  { source: '/settings/account', destination: '/settings/company' },
  { source: '/settings/security', destination: '/settings/profile' },
  { source: '/settings/notifications', destination: '/settings/profile' },
]
const channelsRedirects = () => CHANNELS_MOVES.map((move) => ({ ...move, permanent: true }))
module.exports = { CHANNELS_MOVES, channelsRedirects }
