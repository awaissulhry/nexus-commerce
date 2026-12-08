import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { VisitListPrint } from '../../../../../../../areas/plant/health/print/VisitListPrint'

export const generateMetadata = officeTitle('titles:office.plant.visitListForTheDoctor')

/** Plant › Health & safety › Health surveillance › the visit list for the doctor (a new tab; its reading is recorded). */
export default function VisitListPrintRoute() {
  return (
    <Suspense>
      <VisitListPrint />
    </Suspense>
  )
}
