/** This maker of eBay stands under “New campaign & Excel” now; its market and template go along. */
import { movedTo, type OldQuery } from '../../../../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/create/ebay-priority', searchParams)
}
