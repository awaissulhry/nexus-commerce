import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ReportPrint } from '../../../../../../../areas/production/reports/print/ReportPrint'

export const generateMetadata = officeTitle('titles:office.production.dailyProductionReport')

/** Production › Reports › Print (opened in a new tab from Production reports' ⋯; the print stylesheet hides the frame). */
export default function ProductionReportPrintPage() {
  return (
    <Suspense>
      <ReportPrint />
    </Suspense>
  )
}
