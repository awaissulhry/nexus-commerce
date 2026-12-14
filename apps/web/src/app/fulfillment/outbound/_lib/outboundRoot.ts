/**
 * Where Outbound lives. Its own file, with no imports, so the request proxy (src/proxy.ts) can use it without the
 * route table's icons and React (outboundRoutes.ts re-exports it).
 */
export const OUTBOUND_ROOT = '/fulfillment/outbound'
