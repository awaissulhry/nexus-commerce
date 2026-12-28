/** Suspense: the page reads its address (`useSearchParams`), which waits during prerender. */
import { Suspense } from 'react'
import { ChangeLog } from './ChangeLog'

export const dynamic = 'force-dynamic'

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ChangeLog />
    </Suspense>
  )
}
