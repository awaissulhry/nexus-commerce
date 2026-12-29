'use client'

/**
 * The frame of every Bulk operations page (plan D14, contract C7; board Kit-BulkNav): the band of the DS
 * WorkspaceSubheader NOT pinned (as Settings and the product studio) — its toggle right before the page title opens the
 * area's pages as a drawer from the left, under the top bar and beside the main sidebar — then the page's own content at
 * full width. The band holds the page's DS PageHeader: the crumbs (`bulkOperationsCrumbTrail`, the same source as the
 * panel), the title, the subtitle and the page's actions.
 *
 *   <BulkOperationsFrame title="History" subtitle="Bulk runs, sheet edits and what is scheduled" actions={…}>…</BulkOperationsFrame>
 *
 * `kind`: `page` (History, Exports, Automation: the boards' 26 px top) or `sheet` (the bulk sheet: the band stays pinned at
 * the top while the page scrolls, and the sheet docks under it — Owner D16, 12-09: the page's head (tiles, filters) scrolls
 * away, and once the sheet's toolbar meets the band both stay in view and the sheet has the whole height below the band).
 * The dock is measured: the band's bottom inside the app's scroll container (`main`), stamped as the DS's
 * `--nds-grid-sheet-dock` on the sheet's slot, so the DS sheet is exactly the viewport below the band. The layout and the
 * dock are the DS `AreaFrame` (Stock UI PR 0); the app's side (chrome, plain-click navigation) is `useAreaChrome`.
 */
import { useRef, type ReactNode } from 'react'
// The address WITH its /w/<business> prefix: the panel's native links must keep the business when copied or opened in a
// new tab (as the Reviews and Settings shells). Everything else uses @/lib/workspaces/*.
import { usePathname as useAddressPathname } from 'next/navigation'
import { AreaFrame, PageHeader, WorkspaceSubheader } from '@/design-system/patterns'
import { Breadcrumbs } from '@/design-system/patterns/shell'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { useAreaChrome, useAreaNavigate } from '@/lib/workspaces/useAreaChrome'
import { BULK_OPERATIONS_ROOT, bulkOperationsCrumbTrail, bulkOperationsTitle } from './bulk-operations-nav'
import { buildBulkOperationsNavigation } from './bulk-operations-navigation'

export interface BulkOperationsFrameProps {
  /** The page's title. Default: its row's label ("Bulk operations" on the sheet) — what a loading page shows. */
  title?: ReactNode
  subtitle?: ReactNode
  /** The page's own actions, at the right of its header. */
  actions?: ReactNode
  /** `page` (default) or `sheet`: see the file comment. */
  kind?: 'page' | 'sheet'
  children?: ReactNode
}

export function BulkOperationsFrame({ title, subtitle, actions, kind = 'page', children }: BulkOperationsFrameProps) {
  const address = useAddressPathname() ?? BULK_OPERATIONS_ROOT
  const path = withoutWorkspace(address)
  const { status, has } = useAuth()
  const root = useRef<HTMLDivElement>(null)
  const chrome = useAreaChrome(root)
  const navigate = useAreaNavigate()

  const subheader = (
      <WorkspaceSubheader
        chrome={chrome}
        navigationLabel="Bulk operations navigation"
        title="Bulk operations"
        subtitle="All products"
        groups={buildBulkOperationsNavigation(address, status === 'authed' ? has : undefined)}
        onNavigate={navigate}
        header={
          <PageHeader
            eyebrow={<Breadcrumbs items={bulkOperationsCrumbTrail(path)} LinkComponent={Link} />}
            title={title ?? bulkOperationsTitle(path)}
            subtitle={subtitle}
            actions={actions}
          />
        }
      />
  )
  return <AreaFrame ref={root} kind={kind} phoneTouch subheader={subheader}>{children}</AreaFrame>
}
