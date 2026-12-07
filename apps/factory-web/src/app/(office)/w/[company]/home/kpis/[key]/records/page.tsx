import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { RecordsPage } from '../../../../../../../../areas/home/kpis/RecordsPage'

export const generateMetadata = officeTitle('titles:office.home.kpiRecords')

/** Home › Insights › KPI library › a KPI › the records behind it (SCR-471, B-W2b-429's drills). */
export default function HomeKpiRecordsPage() {
  return (
    <Suspense>
      <RecordsPage />
    </Suspense>
  )
}
