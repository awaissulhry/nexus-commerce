import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { SupplierInvoiceRecord } from '../../../../../../../areas/finance/payables/record/SupplierInvoiceRecord'

export const generateMetadata = officeTitle('titles:office.finance.supplierInvoice')

/** Finance › a supplier invoice (SCR-153 record; `?tab=lines|match|approval`; the old `payment` opens Approval & payment, `activity` Lines with the thread — B-TH-268). */
export default async function FinanceSupplierInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <SupplierInvoiceRecord invoiceId={id} />
    </Suspense>
  )
}
