import { DeliveryPage } from '../../../../floor/warehouse/delivery/DeliveryPage'
import { pageTitle } from '../../../../lib/i18n/page-title'

export const generateMetadata = pageTitle('floor-warehouse:delivery.title')

/** Visited once, a phone opens this page with no network for a day (floor/moves.ts). */
export const unstable_dynamicStaleTime = 86_400

/** `/floor/delivery?order=<purchase order>` — a delivery at the door: "All is here" is one press. */
export default function FloorDeliveryPage() {
  return <DeliveryPage />
}
