import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { InspectionReports } from '../../../../../../../areas/quality/inspections/report/InspectionReports'

export const generateMetadata = officeTitle('titles:office.quality.inspectionReports')

/** Quality › Inspections › Print N reports (SCR-076-reports, a new tab: `?ids=<id>[,<id>…]&language=`). B-W2b-127. */
export default function InspectionReportsRoute() {
  return (
    <Suspense>
      <InspectionReports />
    </Suspense>
  )
}
