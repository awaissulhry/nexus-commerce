/**
 * Outbound area — the menu panel's view of the ONE route table (`_lib/outboundRoutes.ts`, P1 §2b). The panel the heading
 * button opens (outbound-navigation.tsx) draws `OUTBOUND_NAV`; the crumbs and the title come from the route table.
 * Add or move a page in `outboundRoutes.ts` and the panel, the crumbs and Cmd+K follow.
 *
 * Only `live` rows are drawn (honest UI: no row leads to an empty page).
 *
 * Framework-free (no React): the tests import it in Node.
 */
import type { LucideIcon } from 'lucide-react'
import type { NavBadgeTone } from '@/design-system/patterns/navBadgeTone'
import { OUTBOUND_GROUPS, OUTBOUND_ROUTES, findOutboundRoute, type OutboundRoute, type RouteId } from '../_lib/outboundRoutes'

export {
  OUTBOUND_ROOT, OUTBOUND_SUBTITLE, OUTBOUND_TITLE, outboundCrumbTrail, outboundPath, outboundTitle,
  type OutboundCrumb,
} from '../_lib/outboundRoutes'

export interface OutboundNavItem {
  id: RouteId
  label: string
  /** Where the row goes (workspace-free). */
  href: string
  icon: LucideIcon
  /** The permission the API checks for this page's read. */
  permission: string
  /** "Later" on the row. */
  badge?: 'later'
  count?: OutboundRoute['count']
  countTone?: NavBadgeTone
}

export interface OutboundNavGroup {
  id: string
  /** Always a name for a screen reader, even when `hideLabel` keeps it off the screen. */
  label: string
  hideLabel?: boolean
  items: readonly OutboundNavItem[]
}

const ITEMS = new Map<RouteId, OutboundNavItem>(OUTBOUND_ROUTES.filter(route => route.live).map(route => [route.id, {
  id: route.id, label: route.label, href: route.path, icon: route.icon, permission: route.permission,
  badge: route.badge, count: route.count, countTone: route.countTone,
}]))

/** Render order, top to bottom: the live rows of each group; a group with none is left out. */
export const OUTBOUND_NAV: readonly OutboundNavGroup[] = OUTBOUND_GROUPS.map(group => ({
  id: group.id,
  label: group.label,
  hideLabel: group.hideLabel,
  items: OUTBOUND_ROUTES.filter(route => route.group === group.id && route.live).map(route => ITEMS.get(route.id)!),
})).filter(group => group.items.length > 0)

/** The ONE menu row a (workspace-free) address belongs to, query included. None → undefined. */
export function findOutboundNavItem(address: string): OutboundNavItem | undefined {
  const route = findOutboundRoute(address)
  return route ? ITEMS.get(route.id) : undefined
}
