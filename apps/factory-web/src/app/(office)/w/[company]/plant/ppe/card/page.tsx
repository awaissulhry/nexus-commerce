import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { CardTab } from '../../../../../../../areas/plant/ppe/card/CardTab'

export const generateMetadata = officeTitle('titles:office.plant.ppeCard')

/** Plant › Health & safety › PPE for workers › Person PPE card (print) (a new tab): `?person=<employee id>[&person=…]`. */
export default function PpeCardRoute() {
  return (
    <Suspense>
      <CardTab />
    </Suspense>
  )
}
