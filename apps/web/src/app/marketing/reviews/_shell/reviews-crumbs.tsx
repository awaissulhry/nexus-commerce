import type { ReactNode } from 'react'
import { Breadcrumbs } from '@/design-system/patterns'
import Link from '@/lib/workspaces/Link'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { reviewsCrumbTrail } from './reviews-nav'

/**
 * The crumbs for a Reviews page's PageHeader eyebrow: "Marketing › Reviews › [Requests | Insights] › page", from the
 * same source as the sub-sidebar (reviews-nav.ts). The DS `Breadcrumbs` (Bulk operations SHELL-1, 2026-12-08: it draws
 * the markup this file drew by hand) with the workspace `Link`; the page shown carries aria-current. Pass
 * `usePathname()` from `@/lib/workspaces/navigation`:
 *
 *   <PageHeader eyebrow={reviewsCrumbs(pathname)} title="Inbox" actions={<><ReviewsMenuButton />…</>} />
 */
export function reviewsCrumbs(pathname: string): ReactNode {
  return <Breadcrumbs items={reviewsCrumbTrail(withoutWorkspace(pathname))} LinkComponent={Link} />
}
