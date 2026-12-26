/** Suspense: the page reads its address (`useSearchParams`), which waits during prerender. */
import { Suspense } from 'react'
import { Letter } from './_letter/Letter'

export const dynamic = 'force-dynamic'

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Letter />
    </Suspense>
  )
}
