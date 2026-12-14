import { Suspense } from 'react'
import { BySupplierClient } from '../_supplier/BySupplierClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Replenishment › By supplier (ISR v2 RE-4, boards R07 · R07b · R07P · R08 · R09 · R10), drawn in the Replenishment
 * frame: what to order from each supplier, the Send to FBA link card, and Made in house (`?view=in-house`).
 */
export default function ReplenishmentBySupplierPage() {
  return (
    <Suspense fallback={null}>
      <BySupplierClient />
    </Suspense>
  )
}
