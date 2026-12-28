/** The map of the account is a tab of the Control room now: this address sends on to it. */
import { movedTo, type OldQuery } from '../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/rules-automation/control-room?tab=map', searchParams)
}
