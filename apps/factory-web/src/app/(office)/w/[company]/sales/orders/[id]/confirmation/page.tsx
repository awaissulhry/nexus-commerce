import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ConfirmationPdf } from '../../../../../../../../areas/sales/orders/confirmation/ConfirmationPdf'

export const generateMetadata = officeTitle('titles:office.sales.orderConfirmation')

/** B-W2b-323: the order confirmation PDF (design sales.orders tab:orders.confirmation, SCR-430), opened in a new tab. */
export default async function SalesOrderConfirmationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <ConfirmationPdf orderId={id} />
    </Suspense>
  )
}
