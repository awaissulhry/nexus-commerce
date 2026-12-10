/**
 * Outbound v2 — the order popup's address (P1 §2e): `?order=<orderId>&parcel=<shipmentId>` on any Outbound page opens
 * the order popup, on that parcel when one is named (`&section=` names its tab). Pure functions: the tests import
 * them in Node; `OrderModalHost` (ov2/shell) reads and writes the address through them.
 *
 * Old addresses still open the right order: `?drawer=<orderId>` (the #3203 drawer) becomes `?order=`, and `?id=<shipment>`
 * (the dead link from the order page) is a shipment the host first reads to find its order.
 */

type SearchInput = string | URLSearchParams | Record<string, string | string[] | undefined>

function toParams(input: SearchInput): URLSearchParams {
  if (input instanceof URLSearchParams) return new URLSearchParams(input)
  if (typeof input === 'string') return new URLSearchParams(input.startsWith('?') ? input.slice(1) : input)
  const out = new URLSearchParams()
  for (const [key, value] of Object.entries(input)) {
    const first = Array.isArray(value) ? value[0] : value
    if (typeof first === 'string') out.set(key, first)
  }
  return out
}

const clean = (value: string | null): string | null => (value && value.trim() ? value.trim() : null)

export interface OrderParam {
  /** The order the popup shows. */
  order: string | null
  /** The parcel (shipment) it opens on; only with an order. */
  parcel: string | null
  /** The popup's tab (`section`, not `tab`: the Ship queue's own tabs use `tab`); only with an order. */
  section: string | null
  /** An old `?drawer=<orderId>`: replace it with `?order=`. */
  legacyDrawer: string | null
  /** An old `?id=<shipmentId>`: read the shipment, then `?order=<its order>&parcel=<it>`. */
  legacyShipment: string | null
}

export function parseOrderParam(search: SearchInput): OrderParam {
  const p = toParams(search)
  const order = clean(p.get('order'))
  return {
    order,
    parcel: order ? clean(p.get('parcel')) : null,
    section: order ? clean(p.get('section')) : null,
    legacyDrawer: order ? null : clean(p.get('drawer')),
    legacyShipment: order ? null : clean(p.get('id')),
  }
}

/**
 * The query with the popup on `order` (and `parcel`, `section`), or closed when `order` is null. The old `drawer` and `id` keys
 * always go; every other key stays where it was. Returns the query without '?', '' when empty.
 */
export function withOrder(search: SearchInput, order: string | null, parcel?: string | null, section?: string | null): string {
  const p = toParams(search)
  for (const key of ['order', 'parcel', 'section', 'drawer', 'id']) p.delete(key)
  if (order) {
    p.set('order', order)
    if (parcel) p.set('parcel', parcel)
    if (section) p.set('section', section)
  }
  return p.toString()
}

/** `path` with the popup open on `order` (workspace-free in, workspace-free out; the app's Link adds `/w/<id>`). */
export function orderHref(path: string, order: string, parcel?: string | null): string {
  const [base, query = ''] = path.split('?')
  const qs = withOrder(query, order, parcel)
  return qs ? `${base}?${qs}` : base
}
