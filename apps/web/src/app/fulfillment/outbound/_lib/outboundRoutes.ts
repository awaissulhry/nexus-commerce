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
  Upload, Warehouse, type LucideIcon,
} from 'lucide-react'
import type { NavBadgeTone } from '@/design-system/patterns/navBadgeTone'

export const OUTBOUND_ROOT = '/fulfillment/outbound'
export const OUTBOUND_TITLE = 'Outbound'
export const OUTBOUND_SUBTITLE = 'Orders we ship, stock we send'

export type RouteId =
  | 'shipQueue' | 'pickLists' | 'pack' | 'shipments' | 'endOfDay' | 'tracking'
  | 'fbaShipments' | 'fbaAutomation' | 'fnskuLabels' | 'mcf' | 'removals'
  | 'analytics'
  | 'shippingRules' | 'carriers' | 'routing'

export type RouteGroup = 'work' | 'amazon' | 'insights' | 'settings'

export interface OutboundSubPage {
  /** A path under the row's own path, starting with '/'. A segment `[x]` matches any one segment. */
  match: string
  /** The last crumb (and the title while the page names none). */
  label: string | ((path: string) => string)
  frame?: 'sheet' | 'page'
}

export interface OutboundRoute {
  id: RouteId
  label: string
  /** Workspace-free path of the row's own page. */
  path: string
  group: RouteGroup
  icon: LucideIcon
  /** The frame the page draws in (AreaFrame kind). A sub-page may say otherwise. */
  frame: 'sheet' | 'page'
  /** The permission the API checks for the page's own read (apps/api permissions-manifest.ts). */
  permission: string
  /** The page exists and works: the row is in the menu, the crumbs and Cmd+K. */
  live: boolean
  /** "Later" on the board's menu row (a page that holds what Nexus cannot do yet). */
  badge?: 'later'
  /** The menu count this row shows (only when > 0). */
  count?: 'shipQueue' | 'labelToBuy' | 'trackingFailed'
  countTone?: NavBadgeTone
  /** The row this one sits under in the crumbs (FBA shipments › FNSKU labels). */
  parent?: RouteId
  /**
   * While this row is not live, the live row its existing sub-pages belong to. The pack station (`/pack/<shipment>`) works
   * today, its home (`/pack`) lands with U5: until then the station sits under Shipments, as it does on main.
   */
  standIn?: RouteId
  /** The row owns its own address only, never the pages under it (the Ship queue at the root). */
  exact?: boolean
  subPages?: readonly OutboundSubPage[]
  /** The Cmd+K command. `chord` keeps the keys people already know (g f, g k). */
  palette?: { label: string; chord?: string; keywords?: string }
}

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
    permission: 'outbound.manage', live: false,
    palette: { label: 'Go to End of day (pickup, manifest)', keywords: 'end of day pickup manifest closing ritiro fine giornata' },
  },
  {
    id: 'tracking', label: 'Tracking to channels', path: `${R}/tracking`, group: 'work', icon: Upload, frame: 'sheet',
    permission: 'outbound.manage', live: true, count: 'trackingFailed', countTone: 'red',
    palette: { label: 'Go to Tracking to channels', keywords: 'tracking upload channel failed missing tracciamento' },
  },
  {
    id: 'fbaShipments', label: 'FBA shipments', path: `${R}/fba`, group: 'amazon', icon: Warehouse, frame: 'sheet',
    permission: 'inbound.manage', live: true,
    palette: { label: 'Go to FBA shipments', keywords: 'fba shipments draft send to amazon inbound plan shipment spedizione amazon bozza' },
  },
  {
    id: 'fbaAutomation', label: 'FBA automation', path: `${R}/fba/automation`, group: 'amazon', icon: ListChecks, frame: 'page',
    permission: 'inbound.manage', live: true,
    subPages: [
      { match: '/rules/new', label: 'New rule' },
      { match: '/rules/[ruleId]', label: 'Rule' },
      { match: '/skus', label: 'SKU settings', frame: 'sheet' },
      { match: '/drafts/[planId]', label: 'Drafts' },
      { match: '/runs', label: 'Run log', frame: 'sheet' },
      { match: '/settings', label: 'FBA settings' },
    ],
    palette: { label: 'Go to FBA automation', keywords: 'fba automation rules drafts restock automazione' },
  },
  {
    id: 'fnskuLabels', label: 'FNSKU labels', path: `${R}/fba/labels`, group: 'amazon', icon: Barcode, frame: 'page',
    permission: 'fnsku.generate', live: true, parent: 'fbaShipments',
    palette: { label: 'Go to FNSKU labels', keywords: 'fnsku labels barcode amazon etichette' },
  },
  {
    id: 'mcf', label: 'MCF orders', path: `${R}/mcf`, group: 'amazon', icon: PackageOpen, frame: 'sheet',
    permission: 'inventory.view', live: false,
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
    id: 'shippingRules', label: 'Shipping rules', path: `${R}/rules`, group: 'settings', icon: ListChecks, frame: 'page',
    permission: 'inventory.view', live: true,
    palette: { label: 'Go to Shipping Rules' },
  },
  {
    id: 'carriers', label: 'Carriers', path: `${R}/carriers`, group: 'settings', icon: Truck, frame: 'page',
    permission: 'carriers.manage', live: true,
    palette: { label: 'Go to Carriers (Sendcloud, Buy Shipping, BRT, Poste, GLS, DHL, UPS, FedEx)', keywords: 'shipping providers integrations sendcloud brt poste gls dhl ups fedex amazon buy shipping spedizioni corrieri' },
  },
  {
    id: 'routing', label: 'Warehouse routing', path: `${R}/routing`, group: 'settings', icon: ArrowLeftRight, frame: 'page',
    permission: 'carriers.manage', live: true,
    palette: { label: 'Go to Warehouse routing (order routing rules)', keywords: 'routing rules warehouse order log instradamento magazzino' },
  },
]

/** The menu groups, in order. `crumb`: the group shows as a crumb (the boards: "Amazon ships", "Settings"). */
export const OUTBOUND_GROUPS: readonly { id: RouteGroup; label: string; hideLabel: boolean; crumb: boolean }[] = [
  { id: 'work', label: 'Outbound', hideLabel: true, crumb: false },
  { id: 'amazon', label: 'Amazon ships', hideLabel: false, crumb: true },
  { id: 'insights', label: 'Insights', hideLabel: true, crumb: false },
  { id: 'settings', label: 'Settings', hideLabel: false, crumb: true },
]

const BY_ID = new Map(OUTBOUND_ROUTES.map(route => [route.id, route]))

export function outboundRoute(id: RouteId): OutboundRoute {
  const route = BY_ID.get(id)
  if (!route) throw new Error(`Unknown outbound route ${id}`)
  return route
}

export function liveOutboundRoutes(): OutboundRoute[] {
  return OUTBOUND_ROUTES.filter(route => route.live)
}

/** A row's address, workspace-free, with the query parts that have a value. */
export function outboundHref(id: RouteId, query?: Record<string, string | undefined>): string {
  const path = outboundRoute(id).path
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined && value !== '') params.set(key, value)
  const qs = params.toString()
  return qs ? `${path}?${qs}` : path
}

/** The path of a (workspace-free) address without its query, hash and trailing slash. */
export function outboundPath(address: string): string {
  return address.split(/[?#]/)[0].replace(/\/+$/, '') || '/'
}

/** `path` is `prefix` or a page under it. Never a bare prefix: `/fulfillment/outbound` does not own `/fulfillment/outboundx`. */
function under(prefix: string, path: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

/** The sub-page `rest` (the path after the row's own, '/…') is, or undefined. `[x]` matches one segment. */
function matchSubPage(route: OutboundRoute, rest: string): OutboundSubPage | undefined {
  const parts = rest.split('/').filter(Boolean)
  return route.subPages?.find(sub => {
    const want = sub.match.split('/').filter(Boolean)
    return want.length === parts.length && want.every((w, i) => (w.startsWith('[') && w.endsWith(']')) || w === parts[i])
  })
}

/** How long the path a route claims `path` with is (0: it does not). The longest claim wins. */
function claim(route: OutboundRoute, path: string): number {
  if (route.exact) return path === route.path ? route.path.length : 0
  return under(route.path, path) ? route.path.length : 0
}

export interface OutboundLocation {
  /** The route that owns the address (live or not). */
  route: OutboundRoute
  /** The sub-page under it, when the address is one. */
  subPage?: OutboundSubPage
  /** The address is the route's own page. */
  onRoute: boolean
}

/** The route a (workspace-free) address belongs to, query ignored. None → undefined. */
export function findOutboundLocation(address: string): OutboundLocation | undefined {
  const path = outboundPath(address)
  let best: OutboundRoute | undefined
  let bestLength = 0
  for (const route of OUTBOUND_ROUTES) {
    const length = claim(route, path)
    if (length > bestLength) { best = route; bestLength = length }
  }
  if (!best) return undefined
  const onRoute = path === best.path
  return { route: best, onRoute, subPage: onRoute ? undefined : matchSubPage(best, path.slice(best.path.length)) }
}

/** The LIVE menu row an address belongs to (a not-live row hands its working sub-pages to its stand-in). None → undefined. */
export function findOutboundRoute(address: string): OutboundRoute | undefined {
  const at = findOutboundLocation(address)
  if (!at) return undefined
  if (at.route.live) return at.route
  return at.route.standIn && at.subPage ? outboundRoute(at.route.standIn) : undefined
}

export interface OutboundCrumb {
  label: string
  href: string
  /** This crumb is the page shown (aria-current). */
  current: boolean
}

function labelOf(sub: OutboundSubPage, path: string): string {
  return typeof sub.label === 'function' ? sub.label(path) : sub.label
}

/** The first live row of a group: where its crumb goes. */
function groupHref(group: RouteGroup): string {
  return OUTBOUND_ROUTES.find(route => route.group === group && route.live)?.path ?? OUTBOUND_ROOT
}

/**
 * The crumbs for a (workspace-free) address, as the boards draw them. `lastLabel` names the last crumb of a sub-page
 * when the page knows better (the order number on the pack station). On a row's own page it adds a last crumb for a
 * view the page opened by its query (`?batch=` → "Pick lists › B-0912", board O13p); the row's crumb then links back.
 */
export function outboundCrumbTrail(address: string, lastLabel?: string): OutboundCrumb[] {
  const path = outboundPath(address)
  const at = findOutboundLocation(address)
  const trail: OutboundCrumb[] = [
    { label: 'Fulfillment', href: '/fulfillment', current: false },
    { label: OUTBOUND_TITLE, href: OUTBOUND_ROOT, current: path === OUTBOUND_ROOT },
  ]
  if (!at || at.route.id === 'shipQueue') return trail

  // A not-live row: its working sub-pages sit under its stand-in, ending on the row's own name.
  if (!at.route.live) {
    if (!at.route.standIn || !at.subPage) return trail
    const standIn = outboundRoute(at.route.standIn)
    trail.push({ label: standIn.label, href: standIn.path, current: false })
    trail.push({ label: lastLabel ?? at.route.label, href: path, current: true })
    return trail
  }

  const group = OUTBOUND_GROUPS.find(g => g.id === at.route.group)
  if (group?.crumb) trail.push({ label: group.label, href: groupHref(group.id), current: false })
  const parent = at.route.parent ? outboundRoute(at.route.parent) : undefined
  if (parent?.live) trail.push({ label: parent.label, href: parent.path, current: false })
  const queryView = !at.subPage && at.onRoute && !!lastLabel
  trail.push({ label: at.route.label, href: at.route.path, current: at.onRoute && !queryView })
  if (queryView) trail.push({ label: lastLabel!, href: path, current: true })
  if (at.subPage) trail.push({ label: lastLabel ?? labelOf(at.subPage, path), href: path, current: true })
  return trail
}

/** The page's title when it names none (a loading page): the last crumb's words, else "Outbound". */
export function outboundTitle(address: string): string {
  const at = findOutboundLocation(address)
  if (!at) return OUTBOUND_TITLE
  if (at.route.id === 'shipQueue') return at.route.label
  if (!at.route.live) return at.route.standIn && at.subPage ? at.route.label : OUTBOUND_TITLE
  return at.subPage ? labelOf(at.subPage, outboundPath(address)) : at.route.label
}

/** The frame a (workspace-free) address draws in: the sub-page's, else its row's; 'page' when no row owns it. */
export function outboundFrame(address: string): 'sheet' | 'page' {
  const at = findOutboundLocation(address)
  if (!at) return 'page'
  return at.subPage?.frame ?? at.route.frame
}

export interface OutboundCommand {
  id: string
  label: string
  href: string
  icon: LucideIcon
  chord?: string
  keywords?: string
  /** The row's own permission (the API's read rule): Cmd+K hides the command without it, like the area menu. */
  permission: string
}

/** The Cmd+K commands of the area: one per live row with a palette entry, in menu order. */
export function outboundCommands(): OutboundCommand[] {
  return liveOutboundRoutes().flatMap(route => route.palette
    ? [{ id: `goto-outbound-${route.id}`, label: route.palette.label, href: route.path, icon: route.icon, chord: route.palette.chord, keywords: route.palette.keywords, permission: route.permission }]
    : [])
}
