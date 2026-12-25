/** The numbers of all channels are the Overview of the ads; this address goes on working. */
import { movedTo, type OldQuery } from '../ads/_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads', searchParams)
}
