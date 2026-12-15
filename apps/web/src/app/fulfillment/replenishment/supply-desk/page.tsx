import { Suspense } from 'react'
import { SupplyDeskClient } from '../_desk/SupplyDeskClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Replenishment › Supply desk (FBA v3 FW-3, boards X19 · X20), drawn in the Replenishment frame: every SKU at risk, own
 * and at Amazon, and the page that takes the next step. Read only.
 */
export default function ReplenishmentSupplyDeskPage() {
  return (
    <Suspense fallback={null}>
      <SupplyDeskClient />
    </Suspense>
  )
}
