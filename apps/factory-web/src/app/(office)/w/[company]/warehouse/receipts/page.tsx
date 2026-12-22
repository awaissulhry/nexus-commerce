import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { DeliveriesOrAll } from '../../../../../../areas/warehouse/stock-now/Doors'

export const generateMetadata = officeTitle('shell:nav.warehouse.receipts')

/**
 * Stock › Deliveries (areas/warehouse/stock-now); an address with any other question opens the long list of before:
 * Warehouse › Inbound › Receipts (SCR-063; areas/warehouse/nav.ts, permission inventory.stock.view). The company layout
 * above loaded the session and draws the Office shell; the page is the client container (`?view=expected|posted|…`,
 * `?q=`, `?new=1`).
 */
export default function WarehouseReceiptsPage() {
  return (
    <Suspense>
      <DeliveriesOrAll />
    </Suspense>
  )
}
