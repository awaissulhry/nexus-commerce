'use client'

import { use } from 'react'
import { usePortalFrame } from '../../../../../../../portal/shell/frame'
import { SupplierClaimPage } from '../../../../../../../portal/supplier/claims/ClaimPage'
import { NotInAccessHere } from '../../../../../../../portal/supplier/orders/parts'

/** `/p/<party code>/orders/claims/<id>`: one claim, with its answer and its conversation. */
export default function PortalClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { kinds } = usePortalFrame()
  return kinds.includes('SUPPLIER') || kinds.includes('SUBCONTRACTOR') ? <SupplierClaimPage key={id} id={id} /> : <NotInAccessHere />
}
