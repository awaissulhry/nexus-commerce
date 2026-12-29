'use client'

import { usePathname } from 'next/navigation'
import { FloorProblem } from '../floor/problem/FloorProblem'
import { answersNow, codeMissing, isFloorPath } from '../floor/problem/here'
import { PageProblem } from '../shell/problem/PageProblem'
import { startOf } from '../shell/problem/model'

/** gh-b-8 (glitch hunt 12-07, BASE B9): a page that threw while it was drawn — our words, Try again, the way back. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const path = usePathname()
  // The floor's own app threw (its pages have (floor)/error.tsx): the device still shows the red Help and the number.
  if (isFloorPath(path)) return <FloorProblem kind={codeMissing(error) ? 'away' : 'broken'} onRetry={reset} />
  // A program that did not come stays missing for as long as this tab lives (React keeps it so): only the whole page anew brings it, when the
  // server answers (else the browser's own error page would stand here).
  return <PageProblem kind="error" startHref={startOf(path)} onRetry={codeMissing(error) ? () => void answersNow().then((yes) => (yes ? window.location.reload() : reset())) : reset} />
}
