import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { CountsUnderTabs } from '../../../../../../areas/warehouse/stock-now/Doors'

export const generateMetadata = officeTitle('shell:nav.warehouse.counts')

/**
 * Stock › Counts (areas/warehouse/stock-now: the tabs and "Count…" over the list of counts):
 * Warehouse › In the warehouse › Counts (SCR-132; areas/warehouse/nav.ts, permission inventory.counts.view): cycle counts
 * and the year-end physical inventory. The company layout above loaded the session and draws the Office shell; the page
 * is the client container (`?view=`, `?q=`, `?site=`, `?new=1`).
 */
export default function WarehouseCountsPage() {
  return (
    <Suspense>
      <CountsUnderTabs />
    </Suspense>
  )
}
