/** The page of one ad group of Amazon (`_one/OneCampaign.tsx`). */
import { OneCampaign } from '../../../_one/OneCampaign'

export default async function Page({ params }: { params: Promise<{ id: string; agId: string }> }) {
  const { id, agId } = await params
  return <OneCampaign id={id} groupId={agId} channel="AMAZON" />
}
