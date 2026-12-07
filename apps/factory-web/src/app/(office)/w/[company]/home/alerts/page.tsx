import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { Alerts } from '../../../../../../areas/home/alerts/Alerts'

export const generateMetadata = officeTitle('shell:nav.home.alerts')

/** Home › Insights › Alerts (SCR-234, B-W2a-78; `?tile=`, `?severity=`, `?kind=`, `?q=`, `?open=<alert id>`, `?rule=<id>|new`; `#rules`). */
export default function Page() {
  return (
    <Suspense>
      <Alerts />
    </Suspense>
  )
}
