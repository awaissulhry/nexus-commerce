import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { PreventivePage } from '../../../../../../areas/plant/preventive/PreventivePage'
import { MachineTabsOver } from '../../../../../../areas/plant/_tabs/MachineTabs'

export const generateMetadata = officeTitle('shell:nav.plant.preventive')

/**
 * Plant › Maintenance › Preventive & statutory checks (SCR-266; areas/plant/nav.ts, permission plant.view): the statutory
 * checks of the machines on a calendar, their plans and the check register. The client container reads `?view=`,
 * `?month=`, `?day=`, `?due=`, `?ended=`, `?missing=`, `?outcome=`, `?plan=`, `?result=`, `?new=`, `?record=`,
 * `?corrects=`, `?move=`, `?date=`.
 */
export default function PreventiveRoute() {
  return (
    <Suspense>
      <MachineTabsOver on="checks" />
      <PreventivePage />
    </Suspense>
  )
}
