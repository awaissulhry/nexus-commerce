'use client'

import { useParams } from 'next/navigation'
import { PackageRoute } from '../../../../../../portal/customer/packages/PackagePage'

/** `/p/<party code>/packages/<id>` — one package of the customer (a notice, a mail and Home open it here). */
export default function PortalPackagePage() {
  const { id } = useParams<{ id: string }>()
  return <PackageRoute packageId={id} />
}
