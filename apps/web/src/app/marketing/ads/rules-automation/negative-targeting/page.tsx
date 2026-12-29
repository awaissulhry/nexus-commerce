/** Negative targeting: what costs money and never sells, what is stopped, single words, and the rules that do it. Suspense stays: the page reads its address. */
import { Suspense } from 'react'
import { Negatives } from './Negatives'

export const dynamic = 'force-dynamic'

export default function Page() {
  return <Suspense fallback={null}><Negatives /></Suspense>
}
