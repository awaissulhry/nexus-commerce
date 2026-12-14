import type { WorkspaceNavGroup, WorkspaceNavItem } from '@/design-system/patterns/WorkspaceSubheader'
import { navPagePermission } from '@/lib/auth/nav-permissions'
import { withoutWorkspace, workspaceFromPath, workspaceHref } from '@/lib/workspaces/paths'
import { OUTBOUND_NAV, findOutboundNavItem, type OutboundNavItem } from './outbound-nav'
import { countBadge, type OutboundCounts } from './outboundCounts'

/** May this person open the row? Its own permission (the API's read rule) and the page permission of where it goes. */
export function outboundNavItemAllowed(item: OutboundNavItem, has: (permission: string) => boolean): boolean {
  const page = navPagePermission(item.href.split(/[?#]/)[0])
  return (!item.permission || has(item.permission)) && (page === null || has(page))
}

/**
 * The panel of the Outbound sub-sidebar (DS WorkspaceSubheader). Native links keep the business (`/w/<id>/…`) so a copied
 * link or a new tab opens the same business; exactly one row is the current page; rows a person may not open are dropped,
 * and a group left empty is dropped with them. `address` is the address WITH its business prefix, query included.
 * `counts`: the menu counts (`useOutboundPipeline`); a row shows its count only above 0.
 */
export function buildOutboundNavigation(
  address: string,
  hasPermission?: (permission: string) => boolean,
  counts: OutboundCounts = {},
): WorkspaceNavGroup[] {
  const workspaceId = workspaceFromPath(address.split(/[?#]/)[0])
  const active = findOutboundNavItem(withoutWorkspace(address))
  const allowed = (item: OutboundNavItem) => !hasPermission || outboundNavItemAllowed(item, hasPermission)
  const row = (item: OutboundNavItem): WorkspaceNavItem => {
    const Icon = item.icon
    return {
      id: item.href,
      href: workspaceHref(workspaceId, item.href),
      label: item.label,
      icon: <Icon size={16} aria-hidden />,
      active: active === item,
      // A count only above 0, in the row's tone (O-01: Ship queue blue, Shipments yellow, Tracking red).
      ...(countBadge(counts, item.count) !== undefined ? { badge: countBadge(counts, item.count), badgeTone: item.countTone } : {}),
      // O-01: a row the board marks "Later" (Removals: no service or route yet) shows the neutral "Later" tag (lead RULING 03:54).
      ...(item.badge === 'later' ? { badge: 'Later' } : {}),
    }
  }
  return OUTBOUND_NAV.map(group => ({
    id: group.id,
    label: group.label,
    hideLabel: group.hideLabel,
    items: group.items.filter(allowed).map(row),
  })).filter(group => group.items.length > 0)
}
