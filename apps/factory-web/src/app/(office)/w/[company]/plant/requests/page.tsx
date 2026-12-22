import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { RepairsPage } from '../../../../../../areas/plant/repairs/RepairsPage'

export const generateMetadata = officeTitle('shell:nav.plant.requests')

/**
 * Plant › Maintenance › Machine requests (SCR-148; areas/plant/nav.ts, permission plant.view): the breakdowns reported
 * from the stations, one row each until the machine works again. The company layout above loaded the session and draws the
 * Office shell; the page is the client container. With a question of the old queue (`?view=`, `?tile=`, `?site=`,
 * `?open=<request>`, `?report=1`) that queue opens as it always did.
 */
export default function PlantRequestsPage() {
  return (
    <Suspense>
      <RepairsPage />
    </Suspense>
  )
}
