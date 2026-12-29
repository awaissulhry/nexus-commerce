/** A new eBay campaign begins on the page “New campaign & Excel” now. */
import { movedTo, type OldQuery } from '../../../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/create?chs=ebay', searchParams)
}
