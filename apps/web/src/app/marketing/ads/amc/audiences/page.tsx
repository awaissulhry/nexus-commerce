/** Groups of people (Amazon Marketing Cloud) are a part of Analytics now. */
import { movedTo, type OldQuery } from '../../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/analytics?tab=audiences', searchParams)
}
