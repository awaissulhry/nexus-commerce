import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ShipmentRecord } from '../../../../../../../areas/warehouse/shipments/record/ShipmentRecord'

export const generateMetadata = officeTitle('titles:office.warehouse.shipment')

/** Warehouse › a shipment (SCR-067; `?tab=lines|documents|carrier|tracking|export|invoice|activity`). The company layout loaded the shell. */
export default async function WarehouseShipmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <ShipmentRecord shipmentId={id} />
    </Suspense>
  )
}
