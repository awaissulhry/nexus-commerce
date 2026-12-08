/**
 * Bulk operations area — the ONE source for its pages (plan D14, contract C6): the sub-sidebar the heading button opens
 * (bulk-operations-navigation.tsx) and the crumbs every page shows in its PageHeader eyebrow (`bulkOperationsCrumbTrail`).
 * Add or move a page here and the panel and the crumbs follow.
 *
 * Rows: Edit in bulk (the sheet, this address only) · History · Exports (needs `products.export`) · Automation. Group
 * "Elsewhere": Import a file (Catalog transfer) and the Products list — links out of the area, never the current page and
 * never a crumb. `/bulk-operations/imports` and `/bulk-operations/schedules` are redirects, so no row claims them.
 *
 * Framework-free (no React): the tests import it in Node.
 */
import { Download, History, Package, Table, Upload, Workflow, type LucideIcon } from 'lucide-react'

export const BULK_OPERATIONS_ROOT = '/bulk-operations'

export interface BulkOperationsNavItem {
  label: string
  /** Where the row goes (workspace-free). */
  href: string
  icon: LucideIcon
  /** `href` is this row's page only, never an ancestor of the other pages (Edit in bulk). */
  exact?: boolean
  /** A permission the row needs beyond the area's page permission (the API's own rule for that page). */
  permission?: string
  /** A link out of the area: never the current page, never a crumb. */
  elsewhere?: boolean
}

export interface BulkOperationsNavGroup {
  id: string
  /** Always a name for a screen reader, even when `hideLabel` keeps it off the screen. */
  label: string
  /** The label is not drawn (the top group sits under the panel's title). */
  hideLabel?: boolean
  items: readonly BulkOperationsNavItem[]
}

/** Render order, top to bottom (board Kit-BulkNav). */
export const BULK_OPERATIONS_NAV: readonly BulkOperationsNavGroup[] = [
  {
    id: 'pages',
    label: 'Bulk operations',
    hideLabel: true,
    items: [
      { label: 'Edit in bulk', href: BULK_OPERATIONS_ROOT, icon: Table, exact: true },
      { label: 'History', href: `${BULK_OPERATIONS_ROOT}/history`, icon: History },
      { label: 'Exports', href: `${BULK_OPERATIONS_ROOT}/exports`, icon: Download, permission: 'products.export' },
      { label: 'Automation', href: `${BULK_OPERATIONS_ROOT}/automation`, icon: Workflow },
    ],
  },
  {
    id: 'elsewhere',
    label: 'Elsewhere',
    items: [
      { label: 'Import a file', href: '/products/catalog-transfer?tab=sources', icon: Upload, elsewhere: true },
      { label: 'Products list', href: '/products', icon: Package, elsewhere: true },
    ],
  },
]

/** A (workspace-free) path without its query, hash and trailing slash. */
function clean(path: string): string {
  return path.split(/[?#]/)[0].replace(/\/+$/, '') || '/'
}

/** `path` is `prefix` or a page under it. Never a bare prefix: `/bulk-operations` does not own `/bulk-operationsx`. */
function under(prefix: string, path: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

/** The ONE area row a (workspace-free) path belongs to: the longest matching address wins. None → undefined. */
export function findBulkOperationsNavItem(path: string): BulkOperationsNavItem | undefined {
  const at = clean(path)
  let best: BulkOperationsNavItem | undefined
  for (const item of BULK_OPERATIONS_NAV.flatMap(group => group.items)) {
    if (item.elsewhere) continue
    const owns = item.exact ? at === item.href : under(item.href, at)
    if (owns && (!best || item.href.length > best.href.length)) best = item
  }
  return best
}

export interface BulkOperationsCrumb {
  label: string
  href: string
  /** This crumb is the page shown (aria-current). */
  current: boolean
}

/**
 * The crumbs for a (workspace-free) path: "Products › Bulk operations" on the sheet, "Products › Bulk operations ›
 * History" on a page of the area. A record under a page (a rule) ends on that page, which is then a link, not the
 * current page.
 */
export function bulkOperationsCrumbTrail(path: string): BulkOperationsCrumb[] {
  const at = clean(path)
  const trail: BulkOperationsCrumb[] = [
    { label: 'Products', href: '/products', current: false },
    { label: 'Bulk operations', href: BULK_OPERATIONS_ROOT, current: at === BULK_OPERATIONS_ROOT },
  ]
  const item = findBulkOperationsNavItem(at)
  if (item && item.href !== BULK_OPERATIONS_ROOT) trail.push({ label: item.label, href: item.href, current: at === item.href })
  return trail
}

/** The page's title when it names none (a loading page): the row's label; the sheet is "Bulk operations". */
export function bulkOperationsTitle(path: string): string {
  const item = findBulkOperationsNavItem(path)
  return !item || item.href === BULK_OPERATIONS_ROOT ? 'Bulk operations' : item.label
}
