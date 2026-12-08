import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { TravellerPdf } from '../../../../../../../../areas/production/work-orders/every-shift/traveller/TravellerPdf'

export const generateMetadata = officeTitle('titles:office.production.traveller')

/** Traveller PDF with QR (design production.workorders tab:wo-tab-traveller), opened in a new tab from the work order. */
export default async function ProductionWorkOrderTravellerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <TravellerPdf workOrderId={id} />
    </Suspense>
  )
}
