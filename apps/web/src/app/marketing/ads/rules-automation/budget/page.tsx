/** Budgets: the rules and the schedules that move a day budget. The view, the filters and the open window live in the address (`_model/address.ts`). */
import { Suspense } from 'react'
import { Budgets } from './Budgets'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <Suspense fallback={null}><Budgets /></Suspense>
}
