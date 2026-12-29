/** The listings of eBay stand in the Ad Manager now. */
import { movedTo, type OldQuery } from '../../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/campaigns?chs=ebay&level=ads', searchParams)
}
