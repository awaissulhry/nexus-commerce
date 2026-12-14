import { Suspense } from 'react'
import QcClient from '../_qc/QcClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Inbound › Quality check (ISR v2 IN-11, boards I29 On hold, I29 phone, I30 Failed + Scrap, I31 Decided). The old
 * `/fulfillment/inbound/qc-queue` page stays on disk until the switch-over (IN-15 redirects it here).
 */
export default function QcPage() {
  return (
    <Suspense>
      <QcClient />
    </Suspense>
  )
}
