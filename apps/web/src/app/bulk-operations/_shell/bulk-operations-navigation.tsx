import type { WorkspaceNavGroup, WorkspaceNavItem } from '@/design-system/patterns/WorkspaceSubheader'
import { navPagePermission } from '@/lib/auth/nav-permissions'
import { withoutWorkspace, workspaceFromPath, workspaceHref } from '@/lib/workspaces/paths'
import { BULK_OPERATIONS_NAV, findBulkOperationsNavItem, type BulkOperationsNavItem } from './bulk-operations-nav'

/**
 * May this person open the row? Its own permission (Exports: `products.export`) and the page permission of where it
 * goes: a row out of the area is hidden from someone who cannot open that page, instead of leading to "no access".
 */
export function bulkOperationsNavItemAllowed(item: BulkOperationsNavItem, has: (permission: string) => boolean): boolean {
  const page = navPagePermission(item.href.split(/[?#]/)[0])
  return (!item.permission || has(item.permission)) && (page === null || has(page))
}

/**
 * The panel the heading button opens (DS WorkspaceSubheader, not pinned). Native links keep the business (`/w/<id>/…`)
 * so a copied link or a new tab opens the same business; exactly one row is the current page; rows a person may not
 * open are dropped, and a group left empty is dropped with them. `pathname` is the address WITH its business prefix.
 */
export function buildBulkOperationsNavigation(pathname: string, hasPermission?: (permission: string) => boolean): WorkspaceNavGroup[] {
  const workspaceId = workspaceFromPath(pathname)
  const active = findBulkOperationsNavItem(withoutWorkspace(pathname))
  const allowed = (item: BulkOperationsNavItem) => !hasPermission || bulkOperationsNavItemAllowed(item, hasPermission)
  const row = (item: BulkOperationsNavItem): WorkspaceNavItem => {
    const Icon = item.icon
    return {
      id: item.href,
      href: workspaceHref(workspaceId, item.href),
      label: item.label,
      icon: <Icon size={16} aria-hidden />,
      active: active === item,
    }
  }
  return BULK_OPERATIONS_NAV.map(group => ({
    id: group.id,
    label: group.label,
    hideLabel: group.hideLabel,
    items: group.items.filter(allowed).map(row),
  })).filter(group => group.items.length > 0)
}
