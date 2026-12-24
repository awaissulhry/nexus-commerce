import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { OfficeNewOrderRoute } from '../../../../../../../areas/sales/orders/draft/OfficeNewOrderRoute'

export const generateMetadata = officeTitle('titles:office.sales.newOrder')

/** The ONE draft order — `?draft=<id>`, or the start; an old `?party=` goes to that customer's page. */
export default function SalesNewOrderPage() {
  return (
    <Suspense>
      <OfficeNewOrderRoute />
    </Suspense>
  )
}
