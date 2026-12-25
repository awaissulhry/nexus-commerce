/** Make a budget schedule (`?campaigns=`, `?hours=`, `?copy=`), or change one (`?schedule=`). */
import { Suspense } from 'react'
import { BudgetSchedule } from '../BudgetSchedule'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <Suspense fallback={null}><BudgetSchedule /></Suspense>
}
