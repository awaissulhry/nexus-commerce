/** Google stands in the Ad Manager now; old links keep their view, campaign and tab. */
import { movedTo, type OldQuery } from '../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/campaigns?chs=google', searchParams)
}
