import { Suspense } from 'react'
import { BoxLabelsPage } from '../../../../../../areas/warehouse/box-labels/BoxLabelsPage'
import { officeTitle } from '../../../../../../shell/office/page-title'

export const generateMetadata = officeTitle('shell:nav.shipping.boxLabels')

/** Shipping › Box labels (the Owner, 2026-12-22; areas/shipping/nav.ts, permission shipping.settings.view): what a box label shows, per customer. */
export default function WarehouseBoxLabelsPage() {
  return (
    <Suspense>
      <BoxLabelsPage />
    </Suspense>
  )
}
