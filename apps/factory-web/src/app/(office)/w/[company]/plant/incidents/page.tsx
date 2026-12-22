import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { IncidentsPage } from '../../../../../../areas/plant/incidents/IncidentsPage'
import { MachineTabsOver } from '../../../../../../areas/plant/_tabs/MachineTabs'

export const generateMetadata = officeTitle('shell:nav.plant.incidents')

/**
 * Plant › Health & safety › Incidents (SCR-210; areas/plant/nav.ts, permission safety.incidents.view): injuries, near misses
 * and hazards, anonymised by default, with the INAIL deadline banner. The client container reads `?rows=`, `?status=`,
 * `?from=`, `?to=`, `?q=`, `?new=`.
 */
export default function IncidentsRoute() {
  return (
    <Suspense>
      <MachineTabsOver on="accidents" />
      <IncidentsPage />
    </Suspense>
  )
}
