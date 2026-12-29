/** Portfolios are a level of the Ad Manager now; one portfolio still opens at `portfolios/<id>`. */
import { movedTo, type OldQuery } from '../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/campaigns?level=portfolios', searchParams)
}
