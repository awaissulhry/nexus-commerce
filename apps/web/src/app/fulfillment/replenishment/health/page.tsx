import { Suspense } from 'react'
import { HealthClient } from '../_health/HealthClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Replenishment › Health (ISR v2 RE-7, boards R18 · R18b · R18P): the 11 nightly jobs, rebuild and repair, the stockout
 * detector and the forecast quality, drawn in the Replenishment frame.
 */
export default function ReplenishmentHealthPage() {
  return (
    <Suspense fallback={null}>
      <HealthClient />
    </Suspense>
  )
}
