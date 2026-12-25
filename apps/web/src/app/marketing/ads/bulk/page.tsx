/** The files of Excel stand under “New campaign & Excel” now; a link to one file (`job`) opens that file. */
import { movedTo, type OldQuery } from '../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/create?tab=excel', searchParams)
}
