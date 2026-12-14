/**
 * ISR v2 IN-1 — the ONE route table of the Inbound area (boards I00, I00P). Every row of the I00 menu is here once, in
 * menu order; the menu rows, the crumbs, the page title and the Cmd+K commands are derived from the rows that are `live`
 * (shared `fulfillment/_area/areaRoutes.ts`).
 *
 * A row is `live` only when its page exists and works (honest UI: no row leads to an empty page). The unit that builds a
 * page flips ONLY its own `live: true`, in its last commit. `inboundRoutes.vitest.test.ts` pins "live ⇔ page.tsx on disk".
 *
 * During the build the old Inbound page (InboundWorkspace) still draws its own header. The Inbound frame wraps only the
 * pages already rebuilt: `INBOUND_FRAMED` names them, and `inbound/layout.tsx` leaves every other address as it is
 * (no double header). IN-15 removes the old pages and this list with them.
 *
 * Crumbs follow the boards: "Fulfillment › Inbound" on Arrivals, "› <row>" on the others; no group shows as a crumb.
 * Menu badges (I00): Arrivals = shipments not received yet (Expected + In transit + Receiving), Quality check = units
 * waiting, Problems = open problems — all from the strip's one read (`/fulfillment/inbound/kpis` → `strip`).
 *
 * Cmd+K chords: the board's menu foot draws g a / g r / g q / g p, but g a (Audit log), g r (Pricing) and g p (Products)
 * are taken app-wide; only g q (the old QC queue chord) is kept until the lead rules (LEDGER QUESTION IN-1).
 *
 * Framework-free (no React): the tests import it in Node.
 */
import { ClipboardCheck, PackageCheck, ScanLine, TriangleAlert } from 'lucide-react'
import type { AreaCounts } from '../../_area/areaNav'
import { areaPath, areaTable, type AreaDef, type AreaGroup, type AreaRoute } from '../../_area/areaRoutes'

export const INBOUND_ROOT = '/fulfillment/inbound'
export const INBOUND_TITLE = 'Inbound'
export const INBOUND_SUBTITLE = 'Goods coming in, counted and checked'

export type InboundRouteId = 'arrivals' | 'receive' | 'qc' | 'problems'

export type InboundRouteGroup = 'work'

/** The menu counts: one read, the strip block of GET /api/fulfillment/inbound/kpis. */
export type InboundCountKey = 'arrivals' | 'qc' | 'problems'

export type InboundRoute = AreaRoute<InboundRouteId, InboundRouteGroup, InboundCountKey>

/** The read permission of every Inbound page (apps/api permissions-manifest: /api/fulfillment/inbound). */
const READ = 'inbound.manage'

const R = INBOUND_ROOT

/** Every I00 row, in menu order. */
export const INBOUND_ROUTES: readonly InboundRoute[] = [
  {
    id: 'arrivals', label: 'Arrivals', path: R, group: 'work', icon: PackageCheck, frame: 'sheet',
    permission: READ, live: true, exact: true, count: 'arrivals', countTone: 'blue',
    palette: { label: 'Go to Inbound (arrivals)', keywords: 'inbound arrivals shipments expected in transit receiving arrivi spedizioni in arrivo' },
  },
  {
    id: 'receive', label: 'Receive', path: `${R}/receive`, group: 'work', icon: ScanLine, frame: 'page',
    permission: READ, live: true,
    palette: { label: 'Go to Receive (receive desk)', keywords: 'receive scan count goods in ricevi ricevimento merce' },
  },
  {
    id: 'qc', label: 'Quality check', path: `${R}/qc`, group: 'work', icon: ClipboardCheck, frame: 'sheet',
    permission: READ, live: true, count: 'qc', countTone: 'blue',
    palette: { label: 'Go to Quality check (on hold, failed)', chord: 'g q', keywords: 'quality check qc hold failed scrap controllo qualità' },
  },
  {
    id: 'problems', label: 'Problems', path: `${R}/problems`, group: 'work', icon: TriangleAlert, frame: 'sheet',
    permission: READ, live: true, count: 'problems', countTone: 'blue',
    palette: { label: 'Go to Inbound problems (discrepancies)', keywords: 'problems discrepancies short damaged supplier claim problemi discrepanze' },
  },
]

/** One group, its name kept off the screen (I00: the rows sit right under the heading). */
export const INBOUND_GROUPS: readonly AreaGroup<InboundRouteGroup>[] = [
  { id: 'work', label: 'Inbound', hideLabel: true, crumb: false },
]

/** The Inbound area for the shared fulfillment frame (`fulfillment/_area`). */
export const INBOUND_AREA: AreaDef<InboundRouteId, InboundRouteGroup, InboundCountKey> = {
  key: 'inbound', root: INBOUND_ROOT, title: INBOUND_TITLE, subtitle: INBOUND_SUBTITLE,
  routes: INBOUND_ROUTES, groups: INBOUND_GROUPS,
}

/**
 * The rows whose page is the rebuilt (v2) one and draws in the Inbound frame. Each IN unit adds its row in the PR that
 * replaces the old page; until then the old page keeps its own header. IN-15 removes this list.
 */
export const INBOUND_FRAMED: ReadonlySet<InboundRouteId> = new Set<InboundRouteId>(['arrivals', 'receive', 'qc', 'problems'])

const TABLE = areaTable(INBOUND_AREA)

export type InboundCounts = AreaCounts<InboundCountKey>

export const inboundRoute = TABLE.route
export const liveInboundRoutes = TABLE.liveRoutes
/** A row's address, workspace-free, with the query parts that have a value. */
export const inboundHref = TABLE.href
/** The path of a (workspace-free) address without its query, hash and trailing slash. */
export const inboundPath = areaPath
/** The LIVE menu row an address belongs to. None → undefined. */
export const findInboundRoute = TABLE.find
export const inboundCrumbTrail = TABLE.crumbTrail
export const inboundTitle = TABLE.title
export const inboundFrame = TABLE.frame
/** The Cmd+K commands of the area: one per live row with a palette entry, in menu order. */
export const inboundCommands = TABLE.commands

/** The (workspace-free) address draws in the Inbound frame: its row is live and rebuilt. Old pages draw their own. */
export function inboundFramed(address: string): boolean {
  const at = TABLE.location(address)
  return !!at && at.route.live && INBOUND_FRAMED.has(at.route.id)
}
