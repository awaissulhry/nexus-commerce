import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ReadyToShipPage } from '../../../../../../areas/warehouse/ready-to-ship/ReadyToShipPage'

export const generateMetadata = officeTitle('shell:nav.shipping.ourWarehouses')

/** The address of before for what waits in our warehouses (shipping.view): Shipping, opened on its tab "In our warehouse". */
export default function WarehouseOurWarehousesPage() {
  return (
    <Suspense>
      <ReadyToShipPage tab="warehouse" />
    </Suspense>
  )
}
