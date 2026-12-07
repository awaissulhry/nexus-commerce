import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { MachineWall } from '../../../../../../../areas/plant/machines/wall/MachineWall'

export const generateMetadata = officeTitle('titles:office.plant.statusWall')

/** Plant › Machines & tools › Status wall (B-W2b-136; a new tab left open on an office screen: `?site=&show=`; live, read-only). */
export default function PlantMachineWallPage() {
  return (
    <Suspense>
      <MachineWall />
    </Suspense>
  )
}
