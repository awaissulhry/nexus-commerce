/** Is it the same here and at the shops: the part Trust of Ads settings. */
import { movedTo, type OldQuery } from '../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/settings?tab=trust', searchParams)
}
