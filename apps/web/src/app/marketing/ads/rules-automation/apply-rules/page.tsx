/** "Apply rules" is the tab Campaigns of the Control room now: this address sends on to it. */
import { movedTo, type OldQuery } from '../../_shared/movedTo'
import { applyRulesMoved } from './moved'

export const dynamic = 'force-dynamic'

/** The old filters had words of their own. What the new list cannot read is left out, so that nothing is filtered in secret. */
export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  const moved = applyRulesMoved(await searchParams)
  return movedTo(moved.to, Promise.resolve(moved.asked))
}
