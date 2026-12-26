/** Control room: everything that may change the ads by itself. Suspense: the page reads its address (`useSearchParams`), which waits during prerender. */
import { Suspense } from 'react'
import { ControlRoom } from './_room/ControlRoom'

export const dynamic = 'force-dynamic'

export default function Page() {
  return (
    <Suspense fallback={null}>
      <ControlRoom />
    </Suspense>
  )
}
