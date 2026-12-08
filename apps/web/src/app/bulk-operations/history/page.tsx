import type { Metadata } from 'next'
import { Suspense } from 'react'
import HistoryTabs from './HistoryTabs'
import HistoryLoading from './loading'

export const metadata: Metadata = { title: 'Products · Bulk operations · History' }
export const dynamic = 'force-dynamic'

/** Bulk operations › History (HIST-1): Runs · Edits · Scheduled, in the area's frame (HistoryTabs). */
export default function BulkOperationsHistoryPage() {
  return (
    <Suspense fallback={<HistoryLoading />}>
      <HistoryTabs />
    </Suspense>
  )
}
