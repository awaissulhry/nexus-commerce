/** Keyword harvest: searches that sold, the rules that harvest them, and the ad groups they come from. Suspense stays: the page reads its address. */
import { Suspense } from 'react'
import { Harvest } from './Harvest'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <Suspense fallback={null}><Harvest /></Suspense>
}
