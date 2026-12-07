import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { PlanPrint } from '../../../../../../../areas/plant/risk/plan/PlanPrint'

export const generateMetadata = officeTitle('titles:office.plant.improvementPlan')

/** Plant › Risk assessment › Improvement plan (print) (a new tab): `?assessment=&id=&view=`. */
export default function PlanPrintRoute() {
  return (
    <Suspense>
      <PlanPrint />
    </Suspense>
  )
}
