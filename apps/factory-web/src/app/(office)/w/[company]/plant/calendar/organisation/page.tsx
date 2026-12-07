import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { OrganisationPrint } from '../../../../../../../areas/plant/calendar/organisation/OrganisationPrint'

export const generateMetadata = officeTitle('titles:office.plant.safetyOrganisationChart')

/** Plant › Health & safety › Safety calendar › Organisation chart (a new tab, for the notice board): names and contacts. */
export default function SafetyOrganisationPrintRoute() {
  return (
    <Suspense>
      <OrganisationPrint />
    </Suspense>
  )
}
