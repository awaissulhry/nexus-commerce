/**
 * Outbound v2 — the order popup's address (P1 §2e) on the shared window address (`fulfillment/_area/window`):
 * `?order=<orderId>&parcel=<shipmentId>` on any Outbound page opens the order popup, on that parcel when one is named;
 * `&section=` names its tab (not `tab`: the Ship queue's own tabs use `tab`).
 *
 * Old addresses still open the right order: `?drawer=<orderId>` (the #3203 drawer) becomes `?order=`, and `?id=<shipment>`
 * (the dead link from the order page) is a shipment the host first reads to find its order.
 */
import { parseWindowParam, windowHref, withWindow, type SearchInput, type WindowSpec } from '../../_area/window/windowParam'

export const ORDER_WINDOW: WindowSpec = {
  key: 'order',
  with: ['parcel'],
  tabKey: 'section',
  legacy: [{ key: 'drawer', resolve: 'rename' }, { key: 'id', resolve: 'lookup' }],
}

export interface OrderParam {
  /** The order the popup shows. */
  order: string | null
  /** The parcel (shipment) it opens on; only with an order. */
  parcel: string | null
  /** The popup's tab; only with an order. */
  section: string | null
  /** An old `?drawer=<orderId>`: replace it with `?order=`. */
  legacyDrawer: string | null
  /** An old `?id=<shipmentId>`: read the shipment, then `?order=<its order>&parcel=<it>`. */
  legacyShipment: string | null
}

export function parseOrderParam(search: SearchInput): OrderParam {
  const { id, extras, tab, legacy } = parseWindowParam(ORDER_WINDOW, search)
  return {
    order: id,
    parcel: extras.parcel ?? null,
    section: tab,
    legacyDrawer: legacy?.key === 'drawer' ? legacy.value : null,
    legacyShipment: legacy?.key === 'id' ? legacy.value : null,
  }
}

/**
 * The query with the popup on `order` (and `parcel`, `section`), or closed when `order` is null. The old `drawer` and `id` keys
 * always go; every other key stays where it was. Returns the query without '?', '' when empty.
 */
export function withOrder(search: SearchInput, order: string | null, parcel?: string | null, section?: string | null): string {
  return withWindow(ORDER_WINDOW, search, order, { parcel }, section)
}

/** `path` with the popup open on `order` (workspace-free in, workspace-free out; the app's Link adds `/w/<id>`). */
export function orderHref(path: string, order: string, parcel?: string | null): string {
  return windowHref(ORDER_WINDOW, path, order, { parcel })
}
