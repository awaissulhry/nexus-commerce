/** Rank & share: do buyers see us when they search? The words a person watches, every search of the market, and the rules about both. Suspense stays: the page reads its address. */
import { Suspense } from 'react'
import { RankShare } from './RankShare'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <Suspense fallback={null}><RankShare /></Suspense>
}
