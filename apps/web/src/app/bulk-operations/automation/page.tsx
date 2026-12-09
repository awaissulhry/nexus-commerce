import type { Metadata } from 'next'
import { Suspense } from 'react'
import AutomationTabs from './AutomationTabs'
import AutomationLoading from './loading'

export const metadata: Metadata = { title: 'Products · Bulk operations · Automation' }
export const dynamic = 'force-dynamic'

/** Bulk operations › Automation (AUTO-1): Rules · Runs · Waiting for approval, in the area's frame (AutomationTabs). */
export default function BulkOperationsAutomationPage() {
  return (
    <Suspense fallback={<AutomationLoading />}>
      <AutomationTabs />
    </Suspense>
  )
}
