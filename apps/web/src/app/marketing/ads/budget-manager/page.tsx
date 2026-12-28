/** Budget Manager: the money of the ads for a month. The part, the month and the open window live in the address (`BudgetManager.tsx`). */
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { BudgetManager } from './BudgetManager'

export const metadata: Metadata = { title: 'Budget Manager · Nexus Advertising' }
export const dynamic = 'force-dynamic'

export default function Page() {
  return <Suspense fallback={null}><BudgetManager /></Suspense>
}
