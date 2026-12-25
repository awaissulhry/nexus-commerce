/** Bids: the rules that set them, and every keyword with who sets its bid. Suspense stays: the page reads its address. */
import { Suspense } from 'react'
import { Bids } from './Bids'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <Suspense fallback={null}><Bids /></Suspense>
}
