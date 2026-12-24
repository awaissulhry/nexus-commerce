/**
 * fulfillmentLinks (ISR v2 W0-5; absorbs Outbound v2's outboundLinks) — the ONE map of the links between the fulfillment
 * areas and to the rest of Nexus. Outbound v2 (P1 §2f, R5 §2, board O99Links): Every Outbound page
 * builds a link to another Nexus page through `crossLinkHref` (or `OpensInNexus`, which also draws the board words), so a
 * board's `#play-<Board>` link and an "Opens … in Nexus" link land on the same real page everywhere.
 *
 * Board → real page while only Outbound is rebuilt (R5 §2): S05Holds → stock holds, S03ProductDetail → the stock list
 * searched by SKU, S09AmazonFba → FBA Pan-EU, R08FbaSend → Replenishment. When those pages are rebuilt only this map
 * changes. Pages outside every canvas (R-9) keep their own address.
 *
 * `O99_LINKS` is the board's link list, row by row, each with the live address the build uses for it today.
 * `links.vitest.test.ts` pins that every address is a page on disk.
 *
 * Framework-free: the tests import it in Node. Addresses are workspace-free; the app's Link adds `/w/<id>`.
 */
import { outboundHref, OUTBOUND_ROOT } from '../outbound/_lib/outboundRoutes'

const enc = encodeURIComponent

export interface CrossLink {
  /** The board the canvas linked to, or 'outside (R-9)' for a Nexus page no canvas draws. */
  board: string
  /** The words the link carries on the boards. */
  words: string
  to: (arg?: string) => string
}

export const CROSS_LINKS = {
  stockHolds: { board: 'S05Holds', words: 'Holds', to: () => '/fulfillment/stock/reserved' },
  stockProduct: { board: 'S03ProductDetail', words: 'On hand', to: (sku?: string) => `/fulfillment/stock?search=${enc(sku ?? '')}` },
  stockLocations: { board: 'S06Locations', words: 'Open Locations', to: () => '/fulfillment/stock/locations' },
  stockFba: { board: 'S09AmazonFba', words: 'FBA stock', to: () => '/fulfillment/stock/amazon-fba' },
  replenishFba: { board: 'R08FbaSend', words: 'FBA restock', to: () => '/fulfillment/replenishment' },
  inbound: { board: 'I01Expected', words: 'Inbound', to: () => '/fulfillment/inbound' },
  product: { board: 'outside (R-9)', words: 'Opens Product in Nexus', to: (id?: string) => `/products/${enc(id ?? '')}` },
  order: { board: 'outside (R-9)', words: 'Opens Orders in Nexus', to: (id?: string) => `/orders/all?order=${enc(id ?? '')}` },
  // The Returns page opens no return from its address (it reads no `?id=`), so the link is the list, as board O99 draws it.
  returns: { board: 'outside (R-9)', words: 'Opens Returns in Nexus', to: () => '/fulfillment/returns' },
  ordersTrash: { board: 'outside (R-9)', words: 'Opens Trash in Nexus', to: () => '/orders/all?view=trash' },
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

/**
 * Where an order stands in Outbound (GET /api/orders and /api/orders/:id `outboundStage`, the API's
 * order-outbound-stage.ts): the board O33 / O35 "Open in Outbound" goes to the page that shows the order in that state.
 */
export type OutboundStage =
  | 'amazon' | 'mcf' | 'trackingFailed' | 'labelToBuy' | 'trackingMissing' | 'exceptions' | 'labelPrinted' | 'inTransit'
  | 'returned' | 'delivered' | 'shipQueue'

/** The board's `where` words of each stage (the link's title): the page the order opens on. */
export const STAGE_WHERE: Readonly<Record<OutboundStage, string>> = {
  amazon: 'Amazon ships it',
  mcf: 'Amazon MCF',
  trackingFailed: 'Tracking failed',
  labelToBuy: 'Label to buy',
  trackingMissing: 'Tracking to enter',
  exceptions: 'Exceptions',
  labelPrinted: 'Label printed',
  inTransit: 'In transit',
  returned: 'Exceptions',
  delivered: 'Delivered',
  shipQueue: 'Ship queue',
}

/**
 * "Open in Outbound" for one order (O33 / O35, O99 rows O07 O18 O19c O23 O24 O27): the page of its stage, searched
 * for its order number (`q`, the page's own search) so the row is the one in view; the Ship queue and MCF orders open
 * the order popup (`?order=`; MCF on its All tab, so a finished request is listed too). FBA → null (Amazon ships it).
 * An unknown or missing stage (an older API) → the Ship queue popup, as before.
 */
export function orderOutboundHref(order: { id: string; no: string }, stage: OutboundStage | string | null | undefined): string | null {
  const q = order.no
  switch (stage) {
    case 'amazon': return null
    case 'mcf': return outboundHref('mcf', { tab: 'all', order: order.id })
    case 'trackingFailed': return outboundHref('tracking', { tab: 'failed', q })
    case 'trackingMissing': return outboundHref('tracking', { tab: 'missing', q })
    case 'labelToBuy': return outboundHref('shipments', { tab: 'label_to_buy', q })
    case 'labelPrinted': return outboundHref('shipments', { tab: 'label_printed', q })
    case 'inTransit': return outboundHref('shipments', { tab: 'in_transit', q })
    case 'exceptions':
    case 'returned': return outboundHref('shipments', { tab: 'exceptions', q })
    case 'delivered': return outboundHref('shipments', { tab: 'delivered', q })
    default: return `${OUTBOUND_ROOT}?order=${enc(order.id)}`
  }
}

/** The words of the page an order's link opens (the link's title); none for an unknown stage → the Ship queue. */
export function stageWhere(stage: OutboundStage | string | null | undefined): string {
  return STAGE_WHERE[(stage ?? '') as OutboundStage] ?? STAGE_WHERE.shipQueue
}

const SAMPLE = 'sample-1'
const sampleOrder = { id: SAMPLE, no: '402-1' }
const openIn = (stage: OutboundStage) => orderOutboundHref(sampleOrder, stage)!

/** Board O99Links, every row in the board's order. */
export const O99_LINKS: readonly O99Link[] = [
  { kind: 'canvas', to: 'Replenishment · R08FbaSend', why: 'Plan the next FBA send', href: crossLinkHref('replenishFba') },
  { kind: 'canvas', to: 'Stock · S03ProductDetail', why: 'Product stock detail from a pick line', href: crossLinkHref('stockProduct', 'SKU-1') },
  { kind: 'canvas', to: 'Stock · S05Holds', why: 'Stock holds: why units are held back', href: crossLinkHref('stockHolds') },
  { kind: 'canvas', to: 'Stock · S09AmazonFba', why: 'Amazon FBA stock', href: crossLinkHref('stockFba') },
  { kind: 'canvas', to: 'F01FbaAutoHome', why: 'Replenishment R08 FBA restock opens FBA automation', href: outboundHref('fbaShipments', { view: 'proposals' }) },
  { kind: 'nexus', to: 'Opens Orders in Nexus', why: '/w/<ws>/orders/<id>', href: crossLinkHref('order', SAMPLE) },
  { kind: 'nexus', to: 'Opens Product in Nexus', why: '/w/<ws>/products/<id>', href: crossLinkHref('product', SAMPLE) },
  { kind: 'nexus', to: 'Opens Returns in Nexus', why: '/w/<ws>/fulfillment/returns', href: crossLinkHref('returns') },
  { kind: 'nexus', to: 'Opens Trash in Nexus', why: '/w/<ws>/orders/all?view=trash', href: crossLinkHref('ordersTrash') },
  { kind: 'inner', to: 'F01FbaAutoHome', why: 'FBA automation (menu, header, Drafts empty text)', href: outboundHref('fbaShipments', { view: 'proposals' }) },
  { kind: 'inner', to: 'F01FbaAutoHomePhone', why: 'FBA automation (header, Drafts empty text)', href: outboundHref('fbaShipments', { view: 'proposals' }) },
  { kind: 'inner', to: 'O02ShipQueue', why: 'Shipping moved to Outbound', href: outboundHref('shipQueue') },
  // The Orders pages open each order on the page of its stage (orderOutboundHref).
  { kind: 'inner', to: 'O07OrderOverview', why: 'Open in Outbound (ship queue order)', href: openIn('shipQueue') },
  { kind: 'inner', to: 'O18LabelToBuy', why: 'Open in Outbound (label to buy)', href: openIn('labelToBuy') },
  { kind: 'inner', to: 'O19cInTransit', why: 'Open in Outbound (shipped)', href: openIn('inTransit') },
  { kind: 'inner', to: 'O23TrackingFailed', why: 'Open in Outbound (tracking failed)', href: openIn('trackingFailed') },
  { kind: 'inner', to: 'O24TrackingMissing', why: 'Open in Outbound (tracking to enter)', href: openIn('trackingMissing') },
  { kind: 'inner', to: 'O25FbaShipments', why: 'Drafts a rule made, in FBA shipments', href: outboundHref('fbaShipments', { view: 'drafts' }) },
  { kind: 'inner', to: 'O25FbaShipmentsPhone', why: 'Drafts a rule made, in FBA shipments', href: outboundHref('fbaShipments', { view: 'drafts' }) },
  { kind: 'inner', to: 'O26FnskuLabels', why: 'FNSKU labels for a draft', href: outboundHref('fnskuLabels', { plan: SAMPLE }) },
  { kind: 'inner', to: 'O27McfOrders', why: 'Open in Outbound (MCF)', href: openIn('mcf') },
  { kind: 'inner', to: 'O29Analytics', why: 'All carriers side by side', href: outboundHref('analytics') },
  { kind: 'inner', to: 'O30ShippingRules', why: 'Rules / cost check', href: outboundHref('shippingRules') },
  { kind: 'inner', to: 'O31cCarrierMetrics', why: 'Time to deliver per carrier (Analytics › Carriers)', href: CARRIER_METRICS_HREF },
  { kind: 'inner', to: 'O32WarehouseRouting', why: 'Routing rule by name', href: outboundHref('routing') },
  { kind: 'inner', to: 'O33OrdersList', why: 'Breadcrumb back to Orders', href: '/orders' },
  { kind: 'inner', to: 'O34EndOfDay', why: "Today's pickups", href: outboundHref('endOfDay') },
  { kind: 'inner', to: 'O35OrderDetail', why: 'Order number opens the order', href: crossLinkHref('order', SAMPLE) },
]
