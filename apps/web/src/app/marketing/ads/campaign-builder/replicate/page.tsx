/** This maker stands under “New campaign & Excel” now, with everything an old link asked for. */
import { movedTo, type OldQuery } from '../../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/create/replicate', searchParams)
}
