'use client'

import { usePortalFrame } from '../../../../../../portal/shell/frame'
import { SupplierClaimsPage } from '../../../../../../portal/supplier/claims/ClaimsPage'
import { NotInAccessHere } from '../../../../../../portal/supplier/orders/parts'

/** `/p/<party code>/orders/claims?show=waiting|open|all`: our claims about goods a supplier or a workshop sent us. Nobody else has any. */
export default function PortalClaimsPage() {
  const { kinds } = usePortalFrame()
  return kinds.includes('SUPPLIER') || kinds.includes('SUBCONTRACTOR') ? <SupplierClaimsPage /> : <NotInAccessHere />
}
