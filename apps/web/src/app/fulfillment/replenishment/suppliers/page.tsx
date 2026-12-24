import { Suspense } from 'react'
import { BySupplierClient } from '../_supplier/BySupplierClient'

export const dynamic = 'force-dynamic'

export default function SuppliersPage() {
  return <Suspense><BySupplierClient /></Suspense>
}
