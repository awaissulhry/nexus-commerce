import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { RecallPage } from '../../../../../../../../areas/compliance/register/depth/recall/RecallPage'

export const generateMetadata = officeTitle('titles:office.compliance.recallOrWithdrawal')

/** Compliance › PPE register › a recall or withdrawal (SCR-328, B-W2b-271; design pop:rg-recall, the Builder in page mode). */
export default async function RecallRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <RecallPage recallId={decodeURIComponent(id)} />
    </Suspense>
  )
}
