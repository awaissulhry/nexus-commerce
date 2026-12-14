import { Suspense } from 'react'
import { PlanClient } from '../_plan/PlanClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Replenishment › Plan (ISR v2 RE-5, boards R11 · R11b · R12 · R12P · R13): What-if, Cash flow and Events in one page,
 * `?tab=what-if|cash-flow|events`, drawn in the Replenishment frame.
 */
export default function ReplenishmentPlanPage() {
  return (
    <Suspense fallback={null}>
      <PlanClient />
    </Suspense>
  )
}
