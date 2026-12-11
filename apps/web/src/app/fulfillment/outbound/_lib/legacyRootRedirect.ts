/**
 * The old Outbound root-page addresses and where they go now. Framework-free, with no React and no route table: the
 * request proxy (src/proxy.ts) runs it, and outboundParams.ts re-exports what the pages share.
 */

import { OUTBOUND_ROOT } from './outboundRoot'

export const OUTBOUND_SHIPMENTS = `${OUTBOUND_ROOT}/shipments`

export type SearchInput = string | URLSearchParams | Record<string, string | string[] | undefined>

/** Any address form → URLSearchParams (a Next `searchParams` object keeps the first value of a repeated key). */
export function toSearchParams(input: SearchInput): URLSearchParams {
  if (input instanceof URLSearchParams) return new URLSearchParams(input)
  if (typeof input === 'string') return new URLSearchParams(input.startsWith('?') ? input.slice(1) : input)
  const out = new URLSearchParams()
  for (const [key, value] of Object.entries(input)) {
    const first = Array.isArray(value) ? value[0] : value
    if (typeof first === 'string') out.set(key, first)
  }
  return out
}

/** The old order key `?drawer=<orderId>` as today's `?order=` (an `order` already there wins); the rest kept. */
function drawerToOrder(p: URLSearchParams): boolean {
  const drawer = p.get('drawer')
  if (!p.has('drawer')) return false
  p.delete('drawer')
  if (drawer && !p.get('order')) p.set('order', drawer)
  return true
}

/**
 * Where an old root-page address goes now (workspace-free; the caller adds the business), or null to stay. Done in the
 * request proxy (src/proxy.ts), before any page renders: a redirect() thrown from the page left a discarded server render
 * whose dev timing React replayed after the redirect ("'OutboundPage' cannot have a negative time stamp", order-param.spec),
 * and the Ship queue's grid could write its own address over a client-side change.
 *   ?tab=shipments[&search=…][&deleted=true][&order=…&parcel=…][&drawer=…]
 *                                                        → /fulfillment/outbound/shipments (its own page; the Ship
 *                                                          queue's filters stay behind; the order popup goes along)
 *   ?tab=pending[&…]                                      → the Ship queue on `?tab=ready` (the old "pending" IS Ready to
 *                                                          ship; a bare root would land on the grid's remembered tab)
 *   ?drawer=<orderId>[&…]                                 → the same page with `?order=<orderId>`
 * `?id=<shipmentId>` stays: only the API knows its order; the shell's OrderModalHost reads it (the queue keeps it).
 */
export function legacyRootRedirect(input: SearchInput): string | null {
  const p = toSearchParams(input)
  const tab = (p.get('tab') ?? '').trim().toLowerCase()
  if (tab === 'shipments') {
    drawerToOrder(p)
    const keep = new URLSearchParams()
    for (const key of ['search', 'deleted', 'order', 'parcel', 'id']) {
      const value = p.get(key)
      if (value) keep.set(key, value)
    }
    const s = keep.toString()
    return s ? `${OUTBOUND_SHIPMENTS}?${s}` : OUTBOUND_SHIPMENTS
  }
  const moved = drawerToOrder(p)
  if (tab === 'pending') p.set('tab', 'ready')
  if (tab !== 'pending' && !moved) return null
  const s = p.toString()
  return s ? `${OUTBOUND_ROOT}?${s}` : OUTBOUND_ROOT
}
