import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { MachineTags } from '../../../../../../../areas/plant/machines/tags/MachineTags'

export const generateMetadata = officeTitle('titles:office.plant.machineTags')

/** Plant › Machines & tools › Tag sheet (a new tab, `?ids=` the machines: one QR tag each, printed from the browser). */
export default function PlantMachineTagsPage() {
  return (
    <Suspense>
      <MachineTags />
    </Suspense>
  )
}
