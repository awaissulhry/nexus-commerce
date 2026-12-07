import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { SupplierRecord } from '../../../../../../../areas/purchasing/suppliers/record/SupplierRecord'

export const generateMetadata = officeTitle('titles:office.purchasing.supplier')

/** Purchasing › Suppliers › a supplier (SCR-057; `?tab=overview|items|documents|orders|quality|bank|portal`; B-TH-260: old `contacts` → overview, `questionnaire` → documents, `activity` opens the thread). */
export default async function SupplierPage({ params }: { params: Promise<{ partyId: string }> }) {
  const { partyId } = await params
  return (
    <Suspense>
      <SupplierRecord partyId={decodeURIComponent(partyId)} />
    </Suspense>
  )
}
