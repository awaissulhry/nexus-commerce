import { Suspense } from 'react'
import { SuggestionsClient } from './_suggestions/SuggestionsClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Replenishment › Suggestions (ISR v2 RE-2, boards R01 · R02 · R03 · R16), drawn in the Replenishment frame. The old
 * page (`ReplenishmentWorkspace`) stays on disk until RE-8 removes it.
 */
export default function ReplenishmentPage() {
  return (
    <Suspense fallback={null}>
      <SuggestionsClient />
    </Suspense>
  )
}
