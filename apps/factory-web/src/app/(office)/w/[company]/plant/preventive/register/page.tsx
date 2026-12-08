import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { RegisterPrint } from '../../../../../../../areas/plant/preventive/print/RegisterPrint'

export const generateMetadata = officeTitle('titles:office.plant.checkRegisterPrint')

/** Plant › Maintenance › Preventive & statutory checks › Check register (a new tab, for an inspector): `?from=&to=&ids=`. */
export default function CheckRegisterPrintRoute() {
  return (
    <Suspense>
      <RegisterPrint />
    </Suspense>
  )
}
