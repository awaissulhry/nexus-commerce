/**
 * Outbound v2 — the ONE route table of the Outbound area (P1 §2b). Every final O-01 menu row is here once, in menu order.
 * The menu rows, the crumbs, the page title and the Cmd+K commands are all derived from the rows that are `live`.
 *
 * A row is `live` only when its page exists and works (honest UI: no row leads to an empty page). The unit that builds a
 * page flips ONLY its own `live: true`, in its last commit. `outboundRoutes.vitest.test.ts` pins "live ⇔ page.tsx on disk".
 *
 * Crumbs follow the boards: "Fulfillment › Outbound" on the Ship queue (the area's home), "› <row>" on a work page,
 * "› Amazon ships › <row>" and "› Settings › <row>" in those groups, a parent row before its child (FBA shipments › FNSKU
 * labels), and a last crumb for a page under a row (FBA automation › Run log). A page may name its own last crumb (the
 * order number on the pack station); the shell passes it.
 *
 * Framework-free (no React): the tests import it in Node.
 */
import {
  ArrowLeftRight, Barcode, Box, ChartColumn, ClipboardList, Clock, ListChecks, ListTodo, Package, PackageOpen, Truck, Undo2,
  Upload, Warehouse,
} from 'lucide-react'
import type { AreaCounts } from '../../_area/areaNav'
import { areaPath, areaTable, type AreaDef, type AreaGroup, type AreaRoute } from '../../_area/areaRoutes'

export { OUTBOUND_ROOT } from './outboundRoot'
import { OUTBOUND_ROOT } from './outboundRoot'
export const OUTBOUND_TITLE = 'Outbound'
export const OUTBOUND_SUBTITLE = 'Orders we ship, stock we send'

export type RouteId =
  | 'shipQueue' | 'pickLists' | 'pack' | 'shipments' | 'endOfDay' | 'tracking'
  | 'fbaShipments' | 'fnskuLabels' | 'mcf' | 'removals'
  | 'analytics'
  | 'shippingRules' | 'carriers' | 'routing'

export type RouteGroup = 'work' | 'amazon' | 'insights' | 'settings'

export type OutboundRoute = AreaRoute<RouteId, RouteGroup, 'shipQueue' | 'labelToBuy' | 'trackingFailed'>

const R = OUTBOUND_ROOT

/** Every final O-01 row, in menu order. */
export const OUTBOUND_ROUTES: readonly OutboundRoute[] = [
  {
    id: 'shipQueue', label: 'Ship queue', path: R, group: 'work', icon: ListTodo, frame: 'sheet',
    permission: 'outbound.manage', live: true, exact: true, count: 'shipQueue', countTone: 'blue',
    palette: { label: 'Go to Outbound (ship queue)', chord: 'g f' },
  },
  {
    id: 'pickLists', label: 'Pick lists', path: `${R}/pick-list`, group: 'work', icon: ClipboardList, frame: 'sheet',
    permission: 'inventory.view', live: true,
    palette: { label: 'Go to Pick List (warehouse picking)', chord: 'g k' },
  },
  {
    id: 'pack', label: 'Pack', path: `${R}/pack`, group: 'work', icon: Box, frame: 'sheet',
    permission: 'outbound.manage', live: true,
    subPages: [{ match: '/[shipmentId]', label: 'Parcel' }],
    palette: { label: 'Go to Pack (pack station)', keywords: 'pack station scan parcel imballo' },
  },
  {
    id: 'shipments', label: 'Shipments', path: `${R}/shipments`, group: 'work', icon: Package, frame: 'sheet',
    permission: 'outbound.manage', live: true, count: 'labelToBuy', countTone: 'yellow',
    palette: { label: 'Go to Shipments', keywords: 'shipments parcels labels tracking spedizioni etichette' },
  },
  {
    id: 'endOfDay', label: 'End of day', path: `${R}/end-of-day`, group: 'work', icon: Clock, frame: 'page',
    permission: 'outbound.manage', live: true,
    palette: { label: 'Go to End of day (pickup, manifest)', keywords: 'end of day pickup manifest closing ritiro fine giornata' },
  },
  {
    id: 'tracking', label: 'Tracking to channels', path: `${R}/tracking`, group: 'work', icon: Upload, frame: 'sheet',
    permission: 'outbound.manage', live: true, count: 'trackingFailed', countTone: 'red',
    palette: { label: 'Go to Tracking to channels', keywords: 'tracking upload channel failed missing tracciamento' },
  },
  {
    id: 'fbaShipments', label: 'FBA', path: `${R}/fba`, group: 'amazon', icon: Warehouse, frame: 'sheet',
    permission: 'inbound.manage', live: true,
    // The home lands on Today (FW-20, Owner pick FA 1): the plain FBA row says so; Shipments is a view of its own below.
    palette: { label: 'Go to FBA today', keywords: 'fba today what needs me now exceptions cards send to amazon oggi' },
    // The FBA automation lives in the home's views now (P2 §A1): no menu row of its own, its Cmd+K word kept.
    morePalette: [
      { id: 'fbaShipmentList', label: 'Go to FBA shipments', query: { view: 'shipments' }, keywords: 'fba shipments draft send to amazon inbound plan shipment spedizione amazon bozza' },
      { id: 'fbaProposals', label: 'Go to FBA automation (proposals)', query: { view: 'proposals' }, keywords: 'fba automation proposals rules drafts restock automazione' },
      { id: 'fbaRules', label: 'Go to FBA rules and settings', query: { view: 'rules' }, keywords: 'fba automation rules settings level kill switch regole' },
      { id: 'fbaSkus', label: 'Go to FBA SKUs (cover, need, the SKU window)', query: { view: 'skus' }, keywords: 'fba skus sku cover need calculator band runway copertura' },
      { id: 'fbaRuns', label: 'Go to the FBA run log', query: { view: 'runs' }, keywords: 'fba run log runs daily run history automation registro' },
    ],
  },
  {
    id: 'fnskuLabels', label: 'FNSKU labels', path: `${R}/fba/labels`, group: 'amazon', icon: Barcode, frame: 'page',
    permission: 'fnsku.generate', live: true, parent: 'fbaShipments',
    palette: { label: 'Go to FNSKU labels', keywords: 'fnsku labels barcode amazon etichette' },
  },
  {
    id: 'mcf', label: 'MCF orders', path: `${R}/mcf`, group: 'amazon', icon: PackageOpen, frame: 'sheet',
    permission: 'inventory.view', live: true,
    palette: { label: 'Go to MCF orders (Amazon Multi-Channel Fulfillment)', keywords: 'mcf multi channel fulfillment amazon shopify ebay outbound spedizione amazon mcf' },
  },
  {
    id: 'removals', label: 'Removals', path: `${R}/removals`, group: 'amazon', icon: Undo2, frame: 'sheet',
    permission: 'inbound.manage', live: true, badge: 'later',
    palette: { label: 'Go to Removals (FBA)', keywords: 'removal dispose return from amazon fba rimozione' },
  },
  {
    id: 'analytics', label: 'Analytics', path: `${R}/analytics`, group: 'insights', icon: ChartColumn, frame: 'page',
    permission: 'outbound.manage', live: true,
    palette: { label: 'Go to Outbound Analytics (cycle time, late rate, carrier perf)' },
  },
  {
    id: 'shippingRules', label: 'Shipping rules', path: `${R}/rules`, group: 'settings', icon: ListChecks, frame: 'sheet',
    permission: 'inventory.view', live: true,
    palette: { label: 'Go to Shipping Rules' },
  },
  {
    id: 'carriers', label: 'Carriers', path: `${R}/carriers`, group: 'settings', icon: Truck, frame: 'page',
    permission: 'carriers.manage', live: true,
    palette: { label: 'Go to Carriers (Sendcloud, Buy Shipping, BRT, Poste, GLS, DHL, UPS, FedEx)', keywords: 'shipping providers integrations sendcloud brt poste gls dhl ups fedex amazon buy shipping spedizioni corrieri' },
  },
  {
    id: 'routing', label: 'Warehouse routing', path: `${R}/routing`, group: 'settings', icon: ArrowLeftRight, frame: 'sheet',
    permission: 'carriers.manage', live: true,
    palette: { label: 'Go to Warehouse routing (order routing rules)', keywords: 'routing rules warehouse order log instradamento magazzino' },
  },
]

/** The menu groups, in order. `crumb`: the group shows as a crumb (the boards: "Amazon ships", "Settings"). */
export const OUTBOUND_GROUPS: readonly AreaGroup<RouteGroup>[] = [
  { id: 'work', label: 'Outbound', hideLabel: true, crumb: false },
  { id: 'amazon', label: 'Amazon ships', hideLabel: false, crumb: true },
  { id: 'insights', label: 'Insights', hideLabel: true, crumb: false },
  { id: 'settings', label: 'Settings', hideLabel: false, crumb: true },
]

/** The Outbound area for the shared fulfillment frame (`fulfillment/_area`). */
export const OUTBOUND_AREA: AreaDef<RouteId, RouteGroup, NonNullable<OutboundRoute['count']>> = {
  key: 'outbound', root: OUTBOUND_ROOT, title: OUTBOUND_TITLE, subtitle: OUTBOUND_SUBTITLE,
  routes: OUTBOUND_ROUTES, groups: OUTBOUND_GROUPS,
}

const TABLE = areaTable(OUTBOUND_AREA)

/** The menu counts (useOutboundPipeline): shipQueue, labelToBuy, trackingFailed. A count shows only above 0. */
export type OutboundCounts = AreaCounts<NonNullable<OutboundRoute['count']>>

export const outboundRoute = TABLE.route
export const liveOutboundRoutes = TABLE.liveRoutes
/** A row's address, workspace-free, with the query parts that have a value. */
export const outboundHref = TABLE.href
/** The path of a (workspace-free) address without its query, hash and trailing slash. */
export const outboundPath = areaPath
/** The LIVE menu row an address belongs to. None → undefined. */
export const findOutboundRoute = TABLE.find
/** The crumbs for a (workspace-free) address, as the boards draw them (fulfillment/_area/areaRoutes.ts). */
export const outboundCrumbTrail = TABLE.crumbTrail
/** The page's title when it names none (a loading page). */
export const outboundTitle = TABLE.title
/** The frame a (workspace-free) address draws in. */
export const outboundFrame = TABLE.frame
/** The Cmd+K commands of the area: one per live row with a palette entry, in menu order. */
export const outboundCommands = TABLE.commands
