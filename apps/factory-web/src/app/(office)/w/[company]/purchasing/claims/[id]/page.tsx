import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ClaimRecord } from '../../../../../../../areas/purchasing/claims/record/ClaimRecord'

export const generateMetadata = officeTitle('titles:office.purchasing.supplierClaim')

/**
 * Purchasing › a supplier claim or return (SCR-131 record; `?tab=claim|goods|credit|activity`). The company layout above
 * loaded the session and the shell.
 */
export default async function PurchasingClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <ClaimRecord claimId={id} />
    </Suspense>
  )
}
