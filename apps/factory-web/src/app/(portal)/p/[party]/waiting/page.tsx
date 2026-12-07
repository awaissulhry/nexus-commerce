'use client'

import { usePortalFrame } from '../../../../../portal/shell/frame'
import { NotInAccessHere } from '../../../../../portal/supplier/orders/parts'
import { CustomerWaitingPage } from '../../../../../portal/customer/waiting/WaitingPage'

/**
 * `/p/<party code>/waiting` — Home › Waiting for you (F-PR-14; production plan §5, 06-tree B.3): the ONE place the customer answers
 * what we ask (production approvals, order, quality, made-to-measure, payment). gh-c (glitch hunt C12, lead 43's pick A, 12-07): a
 * supplier's and a workshop's approvals (asked on their order or job) are answered here too, the same page — the API reads only the
 * person's own party's requests (GET /portal/approvals, row-level security + portal.approvals.view over that party). A guest is told it
 * is not part of their access; a role without portal.approvals.view reads the same.
 */
export default function PortalWaitingPage() {
  const { kinds } = usePortalFrame()
  if (kinds.includes('CUSTOMER') || kinds.includes('SUPPLIER') || kinds.includes('SUBCONTRACTOR')) return <CustomerWaitingPage />
  return <NotInAccessHere />
}
