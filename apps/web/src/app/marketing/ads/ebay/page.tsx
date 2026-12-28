/** The eBay dashboard is the Overview with eBay chosen; this address goes on working. */
import { movedTo, type OldQuery } from '../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads?chs=ebay', searchParams)
}
