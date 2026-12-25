/** Do the reports of the shops come in time: a part of Trust in Ads settings. */
import { movedTo, type OldQuery } from '../../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/settings?tab=trust', searchParams)
}
