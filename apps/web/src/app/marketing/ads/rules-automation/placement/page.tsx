/** Placements: the three places of each campaign, and the rules that change them. The view, the filters and the open window live in the address (`_model/address.ts`). */
import { Suspense } from 'react'
import { Placements } from './Placements'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <Suspense fallback={null}><Placements /></Suspense>
}
