import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ShippingSettingsPage } from '../../../../../../areas/warehouse/shipping/ShippingSettingsPage'

export const generateMetadata = officeTitle('shell:nav.warehouse.shipping')

/** Warehouse › Settings › Carriers & shipping (SCR-068; permission shipping.settings.view; `?site=<site id>`). */
export default function WarehouseShippingPage() {
  return (
    <Suspense>
      <ShippingSettingsPage />
    </Suspense>
  )
}
