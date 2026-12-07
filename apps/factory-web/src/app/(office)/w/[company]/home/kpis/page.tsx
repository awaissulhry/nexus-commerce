import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { KpisPage } from '../../../../../../areas/home/kpis/KpisPage'

export const generateMetadata = officeTitle('shell:nav.home.kpis')

/**
 * Home › Insights › KPI library (SCR-249; areas/home/nav.ts, permission home.kpis.view): every KPI with its plain
 * definition and its value now. The company layout above loaded the session and draws the Office shell; the page is the
 * client container.
 */
export default function HomeKpisPage() {
  return (
    <Suspense>
      <KpisPage />
    </Suspense>
  )
}
