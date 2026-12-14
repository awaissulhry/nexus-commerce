import { Suspense } from 'react'
import ReceiveClient from '../_receive/ReceiveClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Inbound › Receive (ISR v2 IN-7, boards I20 desk, I21 line, I22 over-receipt, I23 409, I43 done). The old phone page
 * `/fulfillment/inbound/<id>/receive` stays until the switch-over (IN-15) moves its links here (`?shipment=<id>`).
 */
export default function ReceivePage() {
  return (
    <Suspense>
      <ReceiveClient />
    </Suspense>
  )
}
