/** The page of one campaign of eBay (`campaigns/_one/OneCampaign.tsx`). */
import { OneCampaign } from '../../../campaigns/_one/OneCampaign'

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <OneCampaign id={id} channel="EBAY" />
}
