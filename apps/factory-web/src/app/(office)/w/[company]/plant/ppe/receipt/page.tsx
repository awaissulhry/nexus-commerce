import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ReceiptTab } from '../../../../../../../areas/plant/ppe/receipt/ReceiptTab'

export const generateMetadata = officeTitle('titles:office.plant.ppeReceipt')

/** Plant › Health & safety › PPE for workers › Receipt (PDF) (a new tab): `?receipt=<id>[&receipt=…]&at=&language=`. */
export default function PpeReceiptRoute() {
  return (
    <Suspense>
      <ReceiptTab />
    </Suspense>
  )
}
