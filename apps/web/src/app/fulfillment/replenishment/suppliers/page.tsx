import { Suspense } from 'react'
import { SuppliersClient } from '../_suppliers/SuppliersClient'

export const dynamic = 'force-dynamic'

/** Replenishment › Suppliers: what to order from each, all suppliers, what we make ourselves, and new products. */
export default function SuppliersPage() {
  return <Suspense><SuppliersClient /></Suspense>
}
