import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { CheckReport } from '../../../../../../../areas/plant/preventive/report/CheckReport'

export const generateMetadata = officeTitle('titles:office.plant.checkReport')

/** Plant › Maintenance › Preventive & statutory checks › Check report (a new tab from a result): `?result=&language=`. */
export default function CheckReportRoute() {
  return (
    <Suspense>
      <CheckReport />
    </Suspense>
  )
}
