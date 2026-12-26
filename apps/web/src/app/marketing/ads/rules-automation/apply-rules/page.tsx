/** "Apply rules" is the tab Campaigns of the Control room now: this address sends on to it. */
import { movedTo, type OldQuery } from '../../_shared/movedTo'

export const dynamic = 'force-dynamic'

/** The old filters had words of their own. What the new list cannot read is left out, so that nothing is filtered in secret. */
export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  const { q } = await searchParams
  return movedTo('/marketing/ads/rules-automation/control-room?tab=campaigns', Promise.resolve(q ? { q } : {}))
}
