import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { PaperWindow } from '../../../../../../../areas/warehouse/shipments/export/window/PaperWindow'

export const generateMetadata = officeTitle('titles:office.warehouse.commercialInvoicePdf')

/** The Commercial invoice PDF window (SCR-654, a window page: WINDOW_PAGES; B-W2b-412; a CN 22 / CN 23 too): `?shipment=<id>&document=<id>`. */
export default function CustomsPaperWindowRoute() {
  return (
    <Suspense>
      <PaperWindow />
    </Suspense>
  )
}
