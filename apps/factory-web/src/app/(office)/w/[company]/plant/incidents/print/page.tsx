import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { IncidentsPrint } from '../../../../../../../areas/plant/incidents/print/IncidentsPrint'

export const generateMetadata = officeTitle('titles:office.plant.incidentsPrint')

/** Plant › Health & safety › Incidents › the anonymised list for the safety meeting (a new tab): the list's own filters. */
export default function IncidentsPrintRoute() {
  return (
    <Suspense>
      <IncidentsPrint />
    </Suspense>
  )
}
