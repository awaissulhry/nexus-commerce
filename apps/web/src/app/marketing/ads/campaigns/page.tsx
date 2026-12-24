/** Ad Manager: every channel, every market, seven levels (`_manager/AdManager.tsx`). */
import { Suspense } from 'react'
import { AdManager } from './_manager/AdManager'

export const dynamic = 'force-dynamic'
/** Suspense: the page reads its view from the address. */
export default function AdManagerPage() {
  return <Suspense fallback={null}><AdManager /></Suspense>
}
