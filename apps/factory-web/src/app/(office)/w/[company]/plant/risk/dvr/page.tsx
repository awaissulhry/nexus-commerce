import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { DvrTab } from '../../../../../../../areas/plant/risk/dvr/DvrTab'

export const generateMetadata = officeTitle('titles:office.plant.dvr')

/** Plant › Risk assessment › DVR (frozen PDF) (a new tab): `?assessment=&version=&show=seal`. */
export default function DvrRoute() {
  return (
    <Suspense>
      <DvrTab />
    </Suspense>
  )
}
