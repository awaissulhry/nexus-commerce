import type { Metadata } from 'next'
import { Suspense } from 'react'
import { BulkOpsClient } from './_page/BulkOpsClient'
import BulkOperationsLoading from './loading'

export const metadata: Metadata = { title: 'Products · Bulk operations' }

/**
 * Bulk operations › Edit in bulk (plan §3, boards Grid-shared / Grid-states / Grid-phone): the studio's own sheet for
 * many products, one scope at a time. The old flat-file host is gone from this address (its pages keep their own).
 * The page's state is in its address (contract C5), so the client reads it under Suspense.
 */
export default function BulkOperationsPage() {
  return (
    <Suspense fallback={<BulkOperationsLoading />}>
      <BulkOpsClient />
    </Suspense>
  )
}
