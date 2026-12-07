import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { PickingPrint } from '../../../../../../../areas/warehouse/picking/print/PickingPrint'

export const generateMetadata = officeTitle('titles:office.warehouse.pickLists')

/** Warehouse › Picking & kits (print, `?ids=`), opened in a new tab from Picking & kits; the print stylesheet hides the frame. */
export default function WarehousePickingPrintPage() {
  return (
    <Suspense>
      <PickingPrint />
    </Suspense>
  )
}
