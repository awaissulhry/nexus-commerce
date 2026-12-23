'use client'

import { usePathname } from 'next/navigation'
import { FloorProblem } from '../floor/problem/FloorProblem'
import { isFloorPath } from '../floor/problem/here'
import { PageProblem } from '../shell/problem/PageProblem'
import { startOf } from '../shell/problem/model'

/** gh-b-8 (glitch hunt 12-07, BASE B9): an address that leads nowhere (an old or mistyped link) — our words and the way back. */
export default function PageNotFound() {
  const path = usePathname()
  if (isFloorPath(path)) return <FloorProblem kind="nowhere" />
  return <PageProblem kind="notFound" startHref={startOf(path)} />
}
