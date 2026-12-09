/**
 * Outbound area — the ONE source for its pages (plan U1, P3 §2b): the sub-sidebar the heading button opens
 * (outbound-navigation.tsx) and the crumbs every page shows in the frame's PageHeader eyebrow (`outboundCrumbTrail`).
 * Add or move a page here and the panel and the crumbs follow.
 *
 * Rows only for pages that exist and work today (honest UI: no row leads to an empty page). Each later screen PR adds its
 * own row. Until U3 builds `/fulfillment/outbound/shipments`, Shipments is the root page's `?tab=shipments`: the row is the
 * current page exactly when that tab is open, and the pack page (`/pack/<shipment>`) belongs to it.
 *
 * `permission` = what the API checks for the page's own read (apps/api permissions-manifest.ts):
 * shipments and outbound analytics `outbound.manage`; the pick list and shipping rules sit under the `/api/fulfillment`
 * catch-all, `inventory.view`; FBA shipments read `/api/fba/inbound`, `inbound.manage`.
 *
 * Framework-free (no React): the tests import it in Node.
 */
import { BarChart3, ClipboardList, ListChecks, ListTodo, Package, Warehouse, type LucideIcon } from 'lucide-react'

export const OUTBOUND_ROOT = '/fulfillment/outbound'
export const OUTBOUND_TITLE = 'Outbound'
export const OUTBOUND_SUBTITLE = 'Orders we ship, stock we send'

export interface OutboundNavItem {
  label: string
  /** Where the row goes (workspace-free; may carry a query while a page is still a tab of the root page). */
  href: string
  icon: LucideIcon
  /** The row owns its own address only, never the pages under it (Ship queue at the root). */
  exact?: boolean
  /** The root page's `?tab=` this row is (Shipments until its own page exists). */
  tab?: string
  /** More addresses the row owns (the pack page belongs to Shipments). */
  match?: readonly string[]
  /** The permission the API checks for this page's read. */
  permission?: string
}

export interface OutboundNavGroup {
  id: string
  /** Always a name for a screen reader, even when `hideLabel` keeps it off the screen. */
  label: string
  hideLabel?: boolean
  items: readonly OutboundNavItem[]
}

/** Render order, top to bottom. */
export const OUTBOUND_NAV: readonly OutboundNavGroup[] = [
  {
    id: 'work',
    label: 'Outbound',
    hideLabel: true,
    items: [
      { label: 'Ship queue', href: OUTBOUND_ROOT, icon: ListTodo, exact: true, permission: 'outbound.manage' },
      { label: 'Pick lists', href: `${OUTBOUND_ROOT}/pick-list`, icon: ClipboardList, permission: 'inventory.view' },
      {
        label: 'Shipments', href: `${OUTBOUND_ROOT}?tab=shipments`, icon: Package, exact: true, tab: 'shipments',
        match: [`${OUTBOUND_ROOT}/pack`], permission: 'outbound.manage',
      },
    ],
  },
  {
    id: 'amazon',
    label: 'Amazon ships',
    items: [
      { label: 'FBA shipments', href: `${OUTBOUND_ROOT}/fba`, icon: Warehouse, permission: 'inbound.manage' },
    ],
  },
  {
    id: 'insights',
    label: 'Insights',
    hideLabel: true,
    items: [
      { label: 'Analytics', href: `${OUTBOUND_ROOT}/analytics`, icon: BarChart3, permission: 'outbound.manage' },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    items: [
      { label: 'Shipping rules', href: `${OUTBOUND_ROOT}/rules`, icon: ListChecks, permission: 'inventory.view' },
    ],
  },
]

/** The path of a (workspace-free) address without its query, hash and trailing slash. */
export function outboundPath(address: string): string {
  return address.split(/[?#]/)[0].replace(/\/+$/, '') || '/'
}

/** The `?tab=` of an address, or null. */
function tabOf(address: string): string | null {
  const query = address.split('#')[0].split('?')[1]
  return query === undefined ? null : new URLSearchParams(query).get('tab')
}

/** `path` is `prefix` or a page under it. Never a bare prefix: `/fulfillment/outbound` does not own `/fulfillment/outboundx`. */
function under(prefix: string, path: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

/** How long the address a row claims `address` with is (0: it does not). The longest claim wins. */
function claim(item: OutboundNavItem, address: string): number {
  const at = outboundPath(address)
  const own = outboundPath(item.href)
  let best = 0
  if (item.exact ? at === own : under(own, at)) {
    // A row of the root page: Shipments owns the root only with its tab, Ship queue only without it.
    const tab = tabOf(address)
    const tabMatches = item.tab ? tab === item.tab : !OUTBOUND_NAV.some(g => g.items.some(i => i.tab && i.tab === tab))
    if (tabMatches) best = own.length + (item.tab ? 1 : 0)
  }
  for (const extra of item.match ?? []) if (under(extra, at)) best = Math.max(best, extra.length)
  return best
}

/** The ONE area row a (workspace-free) address belongs to, query included. None → undefined. */
export function findOutboundNavItem(address: string): OutboundNavItem | undefined {
  let best: OutboundNavItem | undefined
  let bestLength = 0
  for (const item of OUTBOUND_NAV.flatMap(group => group.items)) {
    const length = claim(item, address)
    if (length > bestLength) { best = item; bestLength = length }
  }
  return best
}

export interface OutboundCrumb {
  label: string
  href: string
  /** This crumb is the page shown (aria-current). */
  current: boolean
}

/**
 * The crumbs for a (workspace-free) address: "Fulfillment › Outbound › <row>". A page under a row (the pack page under
 * Shipments) ends on that row, which is then a link, and a last "Pack" crumb.
 */
export function outboundCrumbTrail(address: string): OutboundCrumb[] {
  const at = outboundPath(address)
  const item = findOutboundNavItem(address)
  const trail: OutboundCrumb[] = [
    { label: 'Fulfillment', href: '/fulfillment', current: false },
    { label: OUTBOUND_TITLE, href: OUTBOUND_ROOT, current: !item && at === OUTBOUND_ROOT },
  ]
  if (!item) return trail
  const onRow = item.exact ? at === outboundPath(item.href) : at === item.href
  trail.push({ label: item.label, href: item.href, current: onRow })
  if (!onRow && under(`${OUTBOUND_ROOT}/pack`, at)) trail.push({ label: 'Pack', href: at, current: true })
  return trail
}

/** The page's title when it names none (a loading page): the row's label, "Pack" on the pack page, else "Outbound". */
export function outboundTitle(address: string): string {
  if (under(`${OUTBOUND_ROOT}/pack`, outboundPath(address))) return 'Pack'
  return findOutboundNavItem(address)?.label ?? OUTBOUND_TITLE
}
