import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { CalendarPrint } from '../../../../../../../areas/plant/calendar/print/CalendarPrint'

export const generateMetadata = officeTitle('titles:office.plant.safetyCalendarPrint')

/** Plant › Health & safety › Safety calendar › Calendar (a new tab, for the periodic safety meeting): `?from=&to=`. */
export default function SafetyCalendarPrintRoute() {
  return (
    <Suspense>
      <CalendarPrint />
    </Suspense>
  )
}
