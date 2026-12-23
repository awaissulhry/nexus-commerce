'use client'

import { FloorProblem } from '../../floor/problem/FloorProblem'

/** A page of the floor that threw: its own page, with the red Help and the number to call. The app around it lives on, so a call still rings. */
export default function FloorPageError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <FloorProblem kind="broken" onRetry={reset} />
}
