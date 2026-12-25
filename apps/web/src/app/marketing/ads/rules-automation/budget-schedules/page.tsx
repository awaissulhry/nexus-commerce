'use client'

/** The address of the budget schedules before they became a view of the page Budgets: a link of before goes there, with what it chose. */
import { Suspense, useEffect } from 'react'
import { useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { modernQuery } from '../budget/_model/address'

function Go() {
  const router = useRouter(), params = useSearchParams()
  useEffect(() => { router.replace(`/marketing/ads/rules-automation/budget?${modernQuery(params?.toString() ?? '', 'budget-schedules')}`) }, [router, params])
  return null
}
export default function Page() {
  return <Suspense fallback={null}><Go /></Suspense>
}
