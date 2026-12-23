import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { RiskPage } from '../../../../../../areas/plant/risk/RiskPage'
import { MachineTabsOver } from '../../../../../../areas/plant/_tabs/MachineTabs'

export const generateMetadata = officeTitle('shell:nav.plant.risk')

/**
 * Plant › Health & safety › Risk assessment (SCR-209; areas/plant/nav.ts, permission safety.view): the assessments (the DVR
 * per site with its versions and signatures), the improvement plan and the role sheets. The client container reads `?view=`,
 * `?tile=`, `?q=`, `?new=`, `?assessment=`, `?sheet=`, `?do=`, `?measure=`.
 */
export default function RiskRoute() {
  return (
    <Suspense>
      <MachineTabsOver on="papers" />
      <RiskPage />
    </Suspense>
  )
}
