import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { KpiPage } from '../../../../../../../areas/home/kpis/KpiPage'

export const generateMetadata = officeTitle('titles:office.home.kpi')

/** Home › Insights › KPI library › a KPI (SCR-470, design home.kpis rec:KPI: Definition, Where used, History). */
export default function HomeKpiPage() {
  return (
    <Suspense>
      <KpiPage />
    </Suspense>
  )
}
