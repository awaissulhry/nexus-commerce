import type { Metadata } from 'next'
import { Suspense } from 'react'
import ExportsTabs from './ExportsTabs'
import ExportsLoading from './loading'

export const metadata: Metadata = { title: 'Products · Bulk operations · Exports' }
export const dynamic = 'force-dynamic'

/** Bulk operations › Exports (EXP-1): Recent · Scheduled, in the area's frame (ExportsTabs). */
export default function BulkOperationsExportsPage() {
  return (
    <Suspense fallback={<ExportsLoading />}>
      <ExportsTabs />
    </Suspense>
  )
}
