import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { SdsTab } from '../../../../../../../areas/plant/chemicals/sds/SdsTab'

export const generateMetadata = officeTitle('titles:office.plant.safetyDataSheet')

/** Plant › Health & safety › Chemicals & waste › SDS (PDF) (a new tab): `?chemical=&sheet=`. */
export default function SdsRoute() {
  return (
    <Suspense>
      <SdsTab />
    </Suspense>
  )
}
