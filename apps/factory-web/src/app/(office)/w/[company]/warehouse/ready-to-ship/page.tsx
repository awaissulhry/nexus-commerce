import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ReadyToShipPage } from '../../../../../../areas/warehouse/ready-to-ship/ReadyToShipPage'

export const generateMetadata = officeTitle('shell:nav.shipping.readyToShip')

/** Shipping (shipping.view): the one page of what goes out, `?tab=` send (first) · way · warehouse · arrived · all (areas/warehouse/ready-to-ship). */
export default function WarehouseReadyToShipPage() {
  return (
    <Suspense>
      <ReadyToShipPage />
    </Suspense>
  )
}
