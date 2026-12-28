/** AI Advertising: goals and the Nexus Brain. Suspense: the page reads its address. */
import { Suspense } from 'react'
import { AiAdvertising } from './AiAdvertising'

export const dynamic = 'force-dynamic'
export default function AiAdvertisingPage() {
  return (
    <Suspense>
      <AiAdvertising />
    </Suspense>
  )
}
