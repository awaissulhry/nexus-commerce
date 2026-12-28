/** This maker of eBay stands under “New campaign & Excel” now. */
import { movedTo, type OldQuery } from '../../../../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/create/ebay-offsite', searchParams)
}
