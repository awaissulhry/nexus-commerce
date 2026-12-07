'use client'

import { usePathname } from 'next/navigation'
import { PageProblem } from '../shell/problem/PageProblem'
import { startOf } from '../shell/problem/model'

/** gh-b-8 (glitch hunt 12-07, BASE B9): a page that threw while it was drawn — our words, Try again, the way back. */
export default function PageError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const path = usePathname()
  return <PageProblem kind="error" startHref={startOf(path)} onRetry={reset} />
}
