import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ReportPrint } from '../../../../../../../../areas/home/reports/print/ReportPrint'

export const generateMetadata = officeTitle('titles:office.home.reportPrint')

/** Home › Insights › Reports › a report as PDF (opened in a new tab; the print stylesheet hides the frame). */
export default function HomeReportPrintPage() {
  return (
    <Suspense>
      <ReportPrint />
    </Suspense>
  )
}
