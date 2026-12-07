import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ReportsPrint } from '../../../../../../../areas/planning/reports/print/ReportsPrint'

export const generateMetadata = officeTitle('titles:office.planning.planningReportsPrintView')

/** Planning › Reports › the print view (SCR-409, a new tab, design tab:print): `?from=`, `?to=`, `?ahead=`, `?weeks=` and the top bar's site. */
export default function PlanningReportsPrintPage() {
  return (
    <Suspense>
      <ReportsPrint />
    </Suspense>
  )
}
