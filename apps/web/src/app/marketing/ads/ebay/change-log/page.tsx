/** The changes of eBay stand in the Change log now, beside the ones of Amazon. */
import { movedTo, type OldQuery } from '../../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/changelog?chs=ebay', searchParams)
}
