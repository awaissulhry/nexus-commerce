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
 * `kind`: `page` (History, Exports, Automation: the boards' 26 px top) or `sheet` (the bulk sheet: 24 px top, and the
 * content is a column that fills the height, for a sheet that scrolls inside its box).
 */
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
// The address WITH its /w/<business> prefix: the panel's native links must keep the business when copied or opened in a
// new tab (as the Reviews and Settings shells). Everything else uses @/lib/workspaces/*.
import { usePathname as useAddressPathname } from 'next/navigation'
import { PageHeader, WorkspaceSubheader, type WorkspaceNavItem, type WorkspaceSubheaderProps } from '@/design-system/patterns'
import { Breadcrumbs } from '@/design-system/patterns/shell'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { BULK_OPERATIONS_ROOT, bulkOperationsCrumbTrail, bulkOperationsTitle } from './bulk-operations-nav'
import { buildBulkOperationsNavigation } from './bulk-operations-navigation'
import styles from './bulk-operations-shell.module.css'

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
  const router = useRouter()
  const { status, has } = useAuth()
  const root = useRef<HTMLDivElement>(null)
  const [chrome, setChrome] = useState<WorkspaceSubheaderProps['chrome']>()

  useEffect(() => {
    setChrome({
      header: document.querySelector<HTMLElement>('.nds-topbar'),
      primaryNavigation: root.current?.closest('.app-rail-host')?.querySelector<HTMLElement>('.h10-rail') ?? null,
    })
  }, [])

  // A plain click stays in the app; a modified click (new tab, new window) follows the native link.
  const navigate = (event: MouseEvent<HTMLAnchorElement>, destination: WorkspaceNavItem) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    router.push(destination.href)
  }

  return (
    <div ref={root} className={styles.frame} data-bo-frame="">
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
      <div className={kind === 'sheet' ? styles.sheet : styles.content}>{children}</div>
    </div>
  )
}
