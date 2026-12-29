/** Overview: the first page of the advertising. The days, the chart, the table and the open window live in the address (`_overview/Overview.tsx`). */
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { Overview } from './_overview/Overview'

export const metadata: Metadata = { title: 'Overview · Nexus Advertising' }
export const dynamic = 'force-dynamic'

export default function Page() {
  return <Suspense fallback={null}><Overview /></Suspense>
}
