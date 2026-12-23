import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { MachinesPage } from '../../../../../../areas/plant/machines/MachinesPage'
import { MachineTabsOver } from '../../../../../../areas/plant/_tabs/MachineTabs'

export const generateMetadata = officeTitle('shell:nav.plant.machines')

/**
 * Plant › Maintenance › Machines & tools (SCR-150; areas/plant/nav.ts, permission plant.view): the register of machines
 * and equipment. The client container reads `?view=`, `?q=`, `?site=`, `?class=` and `?new=1`.
 */
export default function PlantMachinesPage() {
  return (
    <Suspense>
      <MachineTabsOver on="machines" />
      <MachinesPage />
    </Suspense>
  )
}
