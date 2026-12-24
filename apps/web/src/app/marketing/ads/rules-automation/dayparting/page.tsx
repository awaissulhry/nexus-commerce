/** Hourly bids. The list, the map of hours and the window of one plan live in the address (`_model/address.ts`). */
import { Suspense } from 'react'
import { HourlyBids } from './HourlyBids'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <Suspense fallback={null}><HourlyBids /></Suspense>
}
