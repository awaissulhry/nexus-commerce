/**
 * Outbound v2 — the ONE map of the links that leave the Outbound area (P1 §2f, R5 §2, board O99Links). Every Outbound page
 * builds a link to another Nexus page through `crossLinkHref` (or `OpensInNexus`, which also draws the board words), so a
 * board's `#play-<Board>` link and an "Opens … in Nexus" link land on the same real page everywhere.
 *
 * Board → real page while only Outbound is rebuilt (R5 §2): S05Holds → stock holds, S03ProductDetail → the stock list
 * searched by SKU, S09AmazonFba → FBA Pan-EU, R08FbaSend → Replenishment. When those pages are rebuilt only this map
 * changes. Pages outside every canvas (R-9) keep their own address.
 *
 * `O99_LINKS` is the board's link list, row by row, each with the live address the build uses for it today.
 * `outboundLinks.vitest.test.ts` pins that every address is a page on disk.
 *
 * Framework-free: the tests import it in Node. Addresses are workspace-free; the app's Link adds `/w/<id>`.
 */
import { outboundHref, OUTBOUND_ROOT } from './outboundRoutes'

const enc = encodeURIComponent

export interface CrossLink {
  /** The board the canvas linked to, or 'outside (R-9)' for a Nexus page no canvas draws. */
  board: string
  /** The words the link carries on the boards. */
  words: string
  to: (arg?: string) => string
}

export const CROSS_LINKS = {
  stockHolds: { board: 'S05Holds', words: 'Holds', to: () => '/fulfillment/stock/reservations' },
  stockProduct: { board: 'S03ProductDetail', words: 'On hand', to: (sku?: string) => `/fulfillment/stock?search=${enc(sku ?? '')}` },
  stockFba: { board: 'S09AmazonFba', words: 'FBA stock', to: () => '/fulfillment/stock/fba-pan-eu' },
  replenishFba: { board: 'R08FbaSend', words: 'FBA restock', to: () => '/fulfillment/replenishment' },
  product: { board: 'outside (R-9)', words: 'Opens Product in Nexus', to: (id?: string) => `/products/${enc(id ?? '')}` },
  order: { board: 'outside (R-9)', words: 'Opens Orders in Nexus', to: (id?: string) => `/orders/${enc(id ?? '')}` },
  // The Returns page opens no return from its address (it reads no `?id=`), so the link is the list, as board O99 draws it.
  returns: { board: 'outside (R-9)', words: 'Opens Returns in Nexus', to: () => '/fulfillment/returns' },
  ordersTrash: { board: 'outside (R-9)', words: 'Opens Trash in Nexus', to: () => '/orders?showDeleted=true' },
} as const satisfies Record<string, CrossLink>

export type CrossLinkId = keyof typeof CROSS_LINKS

/** The workspace-free address of a cross link. */
export function crossLinkHref(id: CrossLinkId, arg?: string): string {
  return CROSS_LINKS[id].to(arg)
}

/**
 * The Returns list searched for one return or order (`?q=`, the page's own search: RMA number, channel return id, order
 * number, buyer …), since the page opens no return from its address. No search: the plain list.
 */
export function returnsSearchHref(q?: string | null): string {
  return q ? `${crossLinkHref('returns')}?q=${enc(q)}` : crossLinkHref('returns')
}

/** One row of board O99Links: where the link goes on the board, and the live address the build uses for it. */
export interface O99Link {
  /** The board's kind: to another canvas, to a Nexus page no lane draws, or between Outbound pages. */
  kind: 'canvas' | 'nexus' | 'inner'
  /** The board's "Goes to" words. */
  to: string
  /** The board's "Why" words (the route itself for a Nexus page). */
  why: string
  /** The live, workspace-free address (a sample id where the address takes one). */
  href: string
}

/**
 * Analytics' "Settings › Carriers › Metrics": one carrier's window on its Metrics tab (the carriers page reads
 * `?carrier=<code>&tab=<tab>`). The note sits under every carrier's row, so it opens the carrier board O31cCarrierMetrics
 * opens: Sendcloud.
 */
export const CARRIER_METRICS_HREF = outboundHref('carriers', { carrier: 'SENDCLOUD', tab: 'metrics' })

const SAMPLE = 'sample-1'
const openOrder = `${OUTBOUND_ROOT}?order=${SAMPLE}`

/** Board O99Links, every row in the board's order. */
export const O99_LINKS: readonly O99Link[] = [
  { kind: 'canvas', to: 'Replenishment · R08FbaSend', why: 'Plan the next FBA send', href: crossLinkHref('replenishFba') },
  { kind: 'canvas', to: 'Stock · S03ProductDetail', why: 'Product stock detail from a pick line', href: crossLinkHref('stockProduct', 'SKU-1') },
  { kind: 'canvas', to: 'Stock · S05Holds', why: 'Stock holds: why units are held back', href: crossLinkHref('stockHolds') },
  { kind: 'canvas', to: 'Stock · S09AmazonFba', why: 'Amazon FBA stock', href: crossLinkHref('stockFba') },
  { kind: 'canvas', to: 'F01FbaAutoHome', why: 'Replenishment R08 FBA restock opens FBA automation', href: outboundHref('fbaAutomation') },
  { kind: 'nexus', to: 'Opens Orders in Nexus', why: '/w/<ws>/orders/<id>', href: crossLinkHref('order', SAMPLE) },
  { kind: 'nexus', to: 'Opens Product in Nexus', why: '/w/<ws>/products/<id>', href: crossLinkHref('product', SAMPLE) },
  { kind: 'nexus', to: 'Opens Returns in Nexus', why: '/w/<ws>/fulfillment/returns', href: crossLinkHref('returns') },
  { kind: 'nexus', to: 'Opens Trash in Nexus', why: '/w/<ws>/orders?showDeleted=true', href: crossLinkHref('ordersTrash') },
  { kind: 'inner', to: 'F01FbaAutoHome', why: 'FBA automation (menu, header, Drafts empty text)', href: outboundHref('fbaAutomation') },
  { kind: 'inner', to: 'F01FbaAutoHomePhone', why: 'FBA automation (header, Drafts empty text)', href: outboundHref('fbaAutomation') },
  { kind: 'inner', to: 'O02ShipQueue', why: 'Shipping moved to Outbound', href: outboundHref('shipQueue') },
  // The Orders pages open every Outbound order the same way: the order popup on the Ship queue (`?order=`).
  { kind: 'inner', to: 'O07OrderOverview', why: 'Open in Outbound (ship queue order)', href: openOrder },
  { kind: 'inner', to: 'O18LabelToBuy', why: 'Open in Outbound (label to buy)', href: openOrder },
  { kind: 'inner', to: 'O19cInTransit', why: 'Open in Outbound (shipped)', href: openOrder },
  { kind: 'inner', to: 'O23TrackingFailed', why: 'Open in Outbound (tracking failed)', href: openOrder },
  { kind: 'inner', to: 'O24TrackingMissing', why: 'Open in Outbound (tracking to enter)', href: openOrder },
  { kind: 'inner', to: 'O25FbaShipments', why: 'Drafts a rule made, in FBA shipments', href: outboundHref('fbaShipments', { view: 'drafts' }) },
  { kind: 'inner', to: 'O25FbaShipmentsPhone', why: 'Drafts a rule made, in FBA shipments', href: outboundHref('fbaShipments', { view: 'drafts' }) },
  { kind: 'inner', to: 'O26FnskuLabels', why: 'FNSKU labels for a draft', href: outboundHref('fnskuLabels', { plan: SAMPLE }) },
  { kind: 'inner', to: 'O27McfOrders', why: 'Open in Outbound (MCF)', href: openOrder },
  { kind: 'inner', to: 'O29Analytics', why: 'All carriers side by side', href: outboundHref('analytics') },
  { kind: 'inner', to: 'O30ShippingRules', why: 'Rules / cost check', href: outboundHref('shippingRules') },
  { kind: 'inner', to: 'O31cCarrierMetrics', why: 'Time to deliver per carrier (Analytics › Carriers)', href: CARRIER_METRICS_HREF },
  { kind: 'inner', to: 'O32WarehouseRouting', why: 'Routing rule by name', href: outboundHref('routing') },
  { kind: 'inner', to: 'O33OrdersList', why: 'Breadcrumb back to Orders', href: '/orders' },
  { kind: 'inner', to: 'O34EndOfDay', why: "Today's pickups", href: outboundHref('endOfDay') },
  { kind: 'inner', to: 'O35OrderDetail', why: 'Order number opens the order', href: crossLinkHref('order', SAMPLE) },
]
