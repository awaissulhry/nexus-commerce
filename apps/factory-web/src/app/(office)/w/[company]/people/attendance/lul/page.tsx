import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { LulTab } from '../../../../../../../areas/people/attendance/lul/LulTab'

export const generateMetadata = officeTitle('titles:office.people.lulCalendar')

/** People › Attendance › LUL calendar (a new tab: the sealed calendar of a closed month; each opening is recorded). */
export default function PeopleLulPage() {
  return (
    <Suspense>
      <LulTab />
    </Suspense>
  )
}
