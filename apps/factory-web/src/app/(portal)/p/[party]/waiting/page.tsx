'use client'

import { usePortalFrame } from '../../../../../portal/shell/frame'
import { NotInAccessHere } from '../../../../../portal/supplier/orders/parts'
import { CustomerHome } from '../../../../../portal/customer/home/CustomerHome'
import { CustomerWaitingPage } from '../../../../../portal/customer/waiting/WaitingPage'

/**
 * `/p/<party code>/waiting` — what waits for an answer. For a customer it is the first card of Home, so this address (kept for every mail and
 * bookmark, `?decide=<id>` opens the window on that one) shows Home. A supplier's and a workshop's approvals (asked on their order or job)
 * have this page of their own: the API reads only the person's own party's requests (row-level security + portal.approvals.view over that
 * party). A guest is told it is not part of their access; a role without portal.approvals.view reads the same.
 */
export default function PortalWaitingPage() {
  const { kinds } = usePortalFrame()
  if (kinds.includes('CUSTOMER')) return <CustomerHome />
  if (kinds.includes('SUPPLIER') || kinds.includes('SUBCONTRACTOR')) return <CustomerWaitingPage />
  return <NotInAccessHere />
}
