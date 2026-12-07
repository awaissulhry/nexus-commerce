import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { RequestsPrint } from '../../../../../../../areas/plant/requests/print/RequestsPrint'

export const generateMetadata = officeTitle('titles:office.plant.openMachineRequests')

/** Plant › Machine requests › Print (a new tab from the queue's ⋯: the open requests on paper for the shift). */
export default function PlantRequestsPrintPage() {
  return (
    <Suspense>
      <RequestsPrint />
    </Suspense>
  )
}
