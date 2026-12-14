import { Suspense } from 'react'
import ProblemsClient from '../_problems/ProblemsClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Inbound › Problems (ISR v2 IN-13, boards I34 Problems, I34P phone, I35 Acknowledged, I36 Disputed, I37 Closed). The
 * supplier report (I38), its states (I39) and the scorecard (I49) come with IN-14.
 */
export default function ProblemsPage() {
  return (
    <Suspense>
      <ProblemsClient />
    </Suspense>
  )
}
