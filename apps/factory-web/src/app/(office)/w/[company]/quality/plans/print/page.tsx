import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { PlanPrint } from '../../../../../../../areas/quality/plans/print/PlanPrint'

export const generateMetadata = officeTitle('titles:office.quality.inspectionChecklist')

/** Quality › Inspection plans & AQL › the printable checklist (SCR-077-print, a new tab: `?plans=<id>[,<id>]&version=&language=`). */
export default function InspectionPlanPrintRoute() {
  return (
    <Suspense>
      <PlanPrint />
    </Suspense>
  )
}
