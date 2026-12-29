/** The Amazon Ads accounts stand in Ads settings, part Connections: which markets Nexus reads, and where it may change ads. */
import { movedTo, type OldQuery } from '@/app/marketing/ads/_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  return movedTo('/marketing/ads/settings?tab=connections', searchParams)
}
