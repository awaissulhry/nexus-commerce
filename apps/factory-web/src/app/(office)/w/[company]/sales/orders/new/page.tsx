import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { OfficeNewOrderRoute } from '../../../../../../../areas/sales/orders/draft/OfficeNewOrderRoute'

export const generateMetadata = officeTitle('titles:office.sales.newOrder')

/** od-w2.1: `?party=` the typed catalogue order (unchanged); else the ONE draft order — `?draft=<id>`, or the start. */
export default function SalesNewOrderPage() {
  return (
    <Suspense>
      <OfficeNewOrderRoute />
    </Suspense>
  )
}
