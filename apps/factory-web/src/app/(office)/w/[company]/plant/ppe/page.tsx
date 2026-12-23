import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { PpePage } from '../../../../../../areas/plant/ppe/PpePage'
import { MachineTabsOver } from '../../../../../../areas/plant/_tabs/MachineTabs'

export const generateMetadata = officeTitle('shell:nav.plant.ppe')

/**
 * Plant › Health & safety › PPE for workers (SCR-211; areas/plant/nav.ts, permission safety.view): who lacks what, every issue
 * and its receipt, the kits per role and the catalogue. The client container reads `?view=`, the lens's filters, `?issue=`,
 * `?item=`, `?void=`, `?scan=`.
 */
export default function PpeRoute() {
  return (
    <Suspense>
      <MachineTabsOver on="papers" />
      <PpePage />
    </Suspense>
  )
}
