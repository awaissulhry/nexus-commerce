import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { NowOrAll } from '../../../../../../areas/warehouse/stock-now/Doors'

export const generateMetadata = officeTitle('shell:nav.warehouse.stock')

/**
 * Stock › Now (areas/warehouse/stock-now); an address with any other question opens the long list of before:
 * Warehouse › Main › Stock (SCR-060; areas/warehouse/nav.ts, permission inventory.stock.view). The company layout above
 * loaded the session and draws the Office shell; the page is the client container (`?site=&view=&tile=&q=`).
 */
export default function WarehouseStockPage() {
  return (
    <Suspense>
      <NowOrAll />
    </Suspense>
  )
}
