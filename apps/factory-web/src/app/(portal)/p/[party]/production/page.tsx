'use client'

import { usePortalFrame } from '../../../../../portal/shell/frame'
import { NotInAccessHere } from '../../../../../portal/supplier/orders/parts'
import { CustomerProductionPage } from '../../../../../portal/customer/production/ProductionPage'

/**
 * `/p/<party code>/production` — the old address of a customer's orders in production: it opens the Orders page at "Where it is". A
 * customer's only: a supplier, a workshop or a guest is told it is not part of their access; a customer role without it reads the same.
 */
export default function PortalProductionPage() {
  const { kinds } = usePortalFrame()
  if (kinds.includes('CUSTOMER')) return <CustomerProductionPage />
  return <NotInAccessHere />
}
