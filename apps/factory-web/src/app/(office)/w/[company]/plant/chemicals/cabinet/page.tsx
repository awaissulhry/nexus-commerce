import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { CabinetTab } from '../../../../../../../areas/plant/chemicals/cabinet/CabinetTab'

export const generateMetadata = officeTitle('titles:office.plant.cabinetSheet')

/** Plant › Health & safety › Chemicals & waste › Cabinet sheet (a new tab, for the wall): `?site=&code=`. */
export default function CabinetRoute() {
  return (
    <Suspense>
      <CabinetTab />
    </Suspense>
  )
}
