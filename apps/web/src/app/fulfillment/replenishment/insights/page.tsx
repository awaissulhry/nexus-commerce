import { Suspense } from 'react'
import { InsightsClient } from '../_insights/InsightsClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Replenishment › Insights (ISR v2 RE-7, board R19; states R18b): ABC classes with one Recompute, order sizes (EOQ),
 * demand signals, cannibalization, the first forecast of a new listing, and the links to what moved to Stock.
 */
export default function ReplenishmentInsightsPage() {
  return (
    <Suspense fallback={null}>
      <InsightsClient />
    </Suspense>
  )
}
