/** The saved sets stand under “New campaign & Excel”, “Started before”. */
import { movedTo, type OldQuery } from '../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/create?tab=before', searchParams)
}
