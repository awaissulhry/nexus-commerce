'use client'

import { FloorProblem } from '../../floor/problem/FloorProblem'
import { codeMissing } from '../../floor/problem/here'

/** A page of the floor that threw: its own page, with the red Help and the number to call. The app around it lives on, so a call still rings. */
export default function FloorPageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <FloorProblem kind={codeMissing(error) ? 'away' : 'broken'} onRetry={reset} />
}
