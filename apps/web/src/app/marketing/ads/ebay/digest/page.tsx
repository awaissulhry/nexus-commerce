/** The weekly digest of eBay stands in the weeks of the Change log now, beside the week of Amazon. */
import { movedTo, type OldQuery } from '../../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/changelog?view=weeks&chs=ebay', searchParams)
}
