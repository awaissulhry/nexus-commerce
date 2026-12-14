import { Suspense } from 'react'
import { RulesClient } from '../_rules/RulesClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Replenishment › Rules (ISR v2 RE-6, boards R14 · R14b · R15 · R15P · R17): Automation, Auto-PO and Reorder settings
 * in one page, `?tab=automation|auto-po|reorder`, drawn in the Replenishment frame.
 */
export default function ReplenishmentRulesPage() {
  return (
    <Suspense fallback={null}>
      <RulesClient />
    </Suspense>
  )
}
