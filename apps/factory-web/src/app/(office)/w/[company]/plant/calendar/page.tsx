import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { CalendarPage } from '../../../../../../areas/plant/calendar/CalendarPage'
import { MachineTabsOver } from '../../../../../../areas/plant/_tabs/MachineTabs'

export const generateMetadata = officeTitle('shell:nav.plant.calendar')

/**
 * Plant › Health & safety › Safety calendar (SCR-267; areas/plant/nav.ts, permission safety.view): every legal safety
 * deadline in one place, the safety organisation and the RLS notice to INAIL. The client container reads `?view=`,
 * `?month=`, `?day=`, `?tile=`, `?from=`, `?to=`, `?ended=`, `?open=`, `?new=`, `?appoint=`, `?role=`, `?at=`, `?filing=`.
 */
export default function SafetyCalendarRoute() {
  return (
    <Suspense>
      <MachineTabsOver on="papers" />
      <CalendarPage />
    </Suspense>
  )
}
