import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ReportPage } from '../../../../../../../areas/home/reports/ReportPage'

export const generateMetadata = officeTitle('titles:office.home.report')

/** Home › Insights › Reports › a report (SCR-104 rec:Report: Results, Schedule, About). */
export default function HomeReportPage() {
  return (
    <Suspense>
      <ReportPage />
    </Suspense>
  )
}
