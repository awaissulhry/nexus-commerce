/**
 * ISR v2 ST-1 — the ONE route table of the Stock area (boards S00, S00P). Every row of the S00 menu is here once, in
 * menu order; the menu rows, the crumbs, the page title and the Cmd+K commands are derived from the rows that are `live`
 * (shared `fulfillment/_area/areaRoutes.ts`).
 *
 * A row is `live` only when its page exists and works (honest UI: no row leads to an empty page). The unit that builds a
 * page flips ONLY its own `live: true`, in its last commit. `stockRoutes.vitest.test.ts` pins "live ⇔ page.tsx on disk".
 *
 * The Stock frame wraps the rebuilt pages: `STOCK_FRAMED` names them, and `stock/layout.tsx` leaves every other address
 * as it is (no double header). Since ST-19 no old page is left in Stock (the old sync, control tower, drift and import
 * pages and their sub-nav are gone; their addresses redirect to the new tabs), so every row is in the list.
 *
 * Crumbs follow the boards: "Fulfillment › Stock" on the Overview, "› <row>" on the others; no group shows as a crumb.
 *
 * Framework-free (no React): the tests import it in Node.
 */
import {
  ArrowLeftRight, ClipboardCheck, Euro, Hand, History, Layers, LayoutList, Lightbulb, Lock, MapPin, RefreshCw, Upload,
} from 'lucide-react'
import type { AreaCounts } from '../../_area/areaNav'
import { areaPath, areaTable, type AreaDef, type AreaGroup, type AreaRoute } from '../../_area/areaRoutes'

export const STOCK_ROOT = '/fulfillment/stock'
export const STOCK_TITLE = 'Stock'
export const STOCK_SUBTITLE = 'What we have, where it is, what it is worth'

export type StockRouteId =
  | 'overview' | 'movements' | 'reserved' | 'transfers' | 'counts' | 'lots'
  | 'amazonFba'
  | 'valuation' | 'insights'
  | 'syncControl'
  | 'importExport' | 'locations'

export type StockRouteGroup = 'work' | 'amazon' | 'money' | 'channels' | 'setup'

/** The menu counts: one read, `GET /api/stock/nav-counts` (SK-2b). */
export type StockCountKey = 'reserved' | 'transfersInTransit' | 'countsDue' | 'recallsOpen' | 'skusOut' | 'pushFailures'

export type StockRoute = AreaRoute<StockRouteId, StockRouteGroup, StockCountKey>

const R = STOCK_ROOT

/** Every S00 row, in menu order. */
export const STOCK_ROUTES: readonly StockRoute[] = [
  {
    id: 'overview', label: 'Overview', path: R, group: 'work', icon: LayoutList, frame: 'sheet',
    phoneTab: 'Stock',
    permission: 'inventory.view', live: true, exact: true,
    palette: { label: 'Go to Stock (overview)', chord: 'g s', keywords: 'stock inventory on hand available magazzino giacenza' },
  },
  {
    id: 'movements', label: 'Movements', path: `${R}/movements`, group: 'work', icon: History, frame: 'sheet',
    permission: 'inventory.view', live: true,
    palette: { label: 'Go to Stock movements', keywords: 'movements ledger history as of movimenti storico' },
  },
  {
    id: 'reserved', label: 'Reserved', path: `${R}/reserved`, group: 'work', icon: Hand, frame: 'sheet',
    permission: 'inventory.view', live: true, count: 'reserved', countTone: 'blue',
    palette: { label: 'Go to Reserved stock', keywords: 'reserved reservations kept back prenotazioni riservato' },
  },
  {
    id: 'transfers', label: 'Transfers', path: `${R}/transfers`, group: 'work', icon: ArrowLeftRight, frame: 'sheet',
    phoneTab: 'Transfers',
    permission: 'inventory.view', live: true, count: 'transfersInTransit', countTone: 'blue',
    palette: { label: 'Go to Transfers', keywords: 'transfers move between warehouses trasferimenti' },
  },
  {
    id: 'counts', label: 'Counts', path: `${R}/counts`, group: 'work', icon: ClipboardCheck, frame: 'sheet',
    phoneTab: 'Counts',
    permission: 'inventory.view', live: true, count: 'countsDue', countTone: 'yellow',
    subPages: [{ match: '/[id]', label: 'Count', frame: 'page' }],
    palette: { label: 'Go to Counts (cycle counts)', keywords: 'cycle count stocktake inventario conteggio' },
  },
  {
    id: 'lots', label: 'Lots & recalls', path: `${R}/lots`, group: 'work', icon: Layers, frame: 'sheet',
    phoneTab: 'Lots',
    permission: 'inventory.view', live: true, count: 'recallsOpen', countTone: 'red',
    palette: { label: 'Go to Lots & recalls', keywords: 'lots batches expiry recalls serials lotti richiami scadenza' },
  },
  {
    id: 'amazonFba', label: 'Amazon FBA', path: `${R}/amazon-fba`, group: 'amazon', icon: Lock, frame: 'sheet',
    description: 'Read only',
    permission: 'inventory.view', live: true,
    palette: { label: 'Go to Amazon FBA stock (read only)', keywords: 'fba amazon stock pan-eu centres aged unfulfillable' },
  },
  {
    id: 'valuation', label: 'Valuation', path: `${R}/valuation`, group: 'money', icon: Euro, frame: 'page',
    permission: 'inventory.view', live: true,
    palette: { label: 'Go to Stock valuation', keywords: 'valuation value at cost wac turnover valore magazzino' },
  },
  {
    id: 'insights', label: 'Insights', path: `${R}/insights`, group: 'money', icon: Lightbulb, frame: 'page',
    description: 'Stockouts · slow movers · write-off',
    permission: 'inventory.view', live: true, count: 'skusOut', countTone: 'yellow',
    palette: { label: 'Go to Stock insights (stockouts, slow movers, write-off)', keywords: 'stockouts slow movers write-off rotture' },
  },
  {
    id: 'syncControl', label: 'Sync control', path: `${R}/sync-control`, group: 'channels', icon: RefreshCw, frame: 'sheet',
    description: 'Modes · channel reports · push status',
    permission: 'inventory.view', live: true, count: 'pushFailures', countTone: 'red',
    subPages: [{ match: '/product/[masterId]', label: 'Product', frame: 'sheet' }, { match: '/history', label: 'History', frame: 'page' }],
    palette: { label: 'Go to Stock sync control', keywords: 'sync control channel stock follow pin buffer push drift sincronizzazione' },
  },
  {
    id: 'importExport', label: 'Import / Export', path: `${R}/import`, group: 'setup', icon: Upload, frame: 'page',
    permission: 'inventory.view', live: true,
    palette: { label: 'Go to Stock import / export', keywords: 'import export file csv excel aliases importa esporta' },
  },
  {
    id: 'locations', label: 'Locations', path: `${R}/locations`, group: 'setup', icon: MapPin, frame: 'page',
    permission: 'inventory.view', live: true,
    palette: { label: 'Go to Stock locations (warehouses, bins, Shopify)', keywords: 'locations warehouses bins shopify ubicazioni magazzini' },
  },
]

/** The menu groups, in order (S00). No group shows as a crumb (every Stock board: "Fulfillment › Stock › <row>"). */
export const STOCK_GROUPS: readonly AreaGroup<StockRouteGroup>[] = [
  { id: 'work', label: 'Stock', hideLabel: true, crumb: false },
  { id: 'amazon', label: 'Amazon', hideLabel: false, crumb: false },
  { id: 'money', label: 'Money and insights', hideLabel: false, crumb: false },
  { id: 'channels', label: 'Channels', hideLabel: false, crumb: false },
  { id: 'setup', label: 'Setup', hideLabel: false, crumb: false },
]

/** The Stock area for the shared fulfillment frame (`fulfillment/_area`). */
export const STOCK_AREA: AreaDef<StockRouteId, StockRouteGroup, StockCountKey> = {
  key: 'stock', root: STOCK_ROOT, title: STOCK_TITLE, subtitle: STOCK_SUBTITLE,
  routes: STOCK_ROUTES, groups: STOCK_GROUPS,
}

/**
 * The rows whose page is the rebuilt (v2) one and draws in the Stock frame. Each ST unit added its row in the PR that
 * replaced the old page; since ST-19 every row is rebuilt and no old Stock page is left.
 */
export const STOCK_FRAMED: ReadonlySet<StockRouteId> = new Set<StockRouteId>([
  'overview',
  'movements',
  'reserved',
  'transfers',
  'counts',
  'lots',
  'amazonFba',
  'valuation',
  'insights',
  'locations',
  'syncControl',
  'importExport',
])

const TABLE = areaTable(STOCK_AREA)

export type StockCounts = AreaCounts<StockCountKey>

export const stockRoute = TABLE.route
export const liveStockRoutes = TABLE.liveRoutes
/** A row's address, workspace-free, with the query parts that have a value. */
export const stockHref = TABLE.href
/** The path of a (workspace-free) address without its query, hash and trailing slash. */
export const stockPath = areaPath
/** The LIVE menu row an address belongs to. None → undefined. */
export const findStockRoute = TABLE.find
export const stockCrumbTrail = TABLE.crumbTrail
export const stockTitle = TABLE.title
export const stockFrame = TABLE.frame
/** The Cmd+K commands of the area: one per live row with a palette entry, in menu order. */
export const stockCommands = TABLE.commands

/** The (workspace-free) address draws in the Stock frame: its row is live and rebuilt. Old pages draw their own. */
export function stockFramed(address: string): boolean {
  const at = TABLE.location(address)
  return !!at && at.route.live && STOCK_FRAMED.has(at.route.id)
}
