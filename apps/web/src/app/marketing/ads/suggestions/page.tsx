/** Suspense: the page reads its address (`useSearchParams`), which waits during prerender. */
import { Suspense } from 'react'
import { Suggestions } from './Suggestions'

export const dynamic = 'force-dynamic'

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Suggestions />
    </Suspense>
  )
}
