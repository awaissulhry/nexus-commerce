import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { OrderRecord } from '../../../../../../../areas/sales/orders/record/OrderRecord'

export const generateMetadata = officeTitle('titles:office.sales.order')

/**
 * Sales › an order (SCR-039; `?tab=lines|dates|production|shipments|money|documents|activity`). The company layout above
 * loaded the session and the shell.
 */
export default async function SalesOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <OrderRecord orderId={id} />
    </Suspense>
  )
}
