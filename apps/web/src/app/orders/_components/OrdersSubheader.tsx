'use client'

/**
 * The Orders area's band (boards O33OrdersList and O35OrderDetail draw the same one): the DS WorkspaceSubheader with the
 * panel toggle and the area menu (All orders · Trash), the page's PageHeader inside it. The list and an order's page
 * both use it, so /orders and /orders/<id> are one area (audit O35 MUST: the order page had the old padded shell).
 *
 *   const root = useRef<HTMLDivElement>(null)
 *   <AreaFrame ref={root} subheader={<OrdersSubheader root={root} active="all" header={<PageHeader … />} />}>
 *
 * The AppShell gives every /orders page the edge-to-edge frame (its `subheaderShell`).
 */
import type { ReactNode, RefObject } from 'react'
import { ShoppingCart, Trash2 } from 'lucide-react'
import { usePathname as useAddressPathname } from 'next/navigation'
import { WorkspaceSubheader } from '@/design-system/patterns'
import { useAreaChrome, useAreaNavigate } from '@/lib/workspaces/useAreaChrome'
import { workspaceFromPath, workspaceHref } from '@/lib/workspaces/paths'

export const ORDERS_TRASH_HREF = '/orders?showDeleted=true'

export function OrdersSubheader({ root, active, header }: { root: RefObject<HTMLDivElement | null>; active: 'all' | 'trash'; header: ReactNode }) {
  const chrome = useAreaChrome(root)
  const navigate = useAreaNavigate()
  // The menu's native links keep the business prefix (copied or opened in a new tab).
  const workspaceId = workspaceFromPath(useAddressPathname() ?? '')
  const groups = [{
    id: 'orders', label: 'Orders', items: [
      { id: 'all', label: 'All orders', href: workspaceHref(workspaceId, '/orders'), active: active === 'all', icon: <ShoppingCart size={16} aria-hidden /> },
      { id: 'trash', label: 'Trash', href: workspaceHref(workspaceId, ORDERS_TRASH_HREF), active: active === 'trash', icon: <Trash2 size={16} aria-hidden /> },
    ],
  }]
  return (
    <WorkspaceSubheader
      chrome={chrome}
      navigationLabel="Orders navigation"
      title="Orders"
      subtitle="All channels"
      groups={groups}
      onNavigate={navigate}
      header={header}
    />
  )
}
