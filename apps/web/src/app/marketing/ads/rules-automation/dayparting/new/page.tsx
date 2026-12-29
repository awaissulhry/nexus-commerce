/** New hourly plan, and "Change the plan" (`?plan=<id>`). */
import { Suspense } from 'react'
import { HourlyPlan } from '../HourlyPlan'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <Suspense fallback={null}><HourlyPlan /></Suspense>
}
