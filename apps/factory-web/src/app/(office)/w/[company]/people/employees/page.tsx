import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { PeoplePage } from '../../../../../../areas/people/everybody/PeoplePage'

export const generateMetadata = officeTitle('shell:nav.people.employees')

/**
 * People (areas/people/nav.ts, permission people.view): Everybody, office and floor in one list with what is missing. With a question of
 * the staff register (SCR-084: the HR register, teams with today's loans, leavers in progress) the register opens as before. The client container reads `?tile=`, `?rows=`, `?q=`, `?view=teams`, `?line=`, `?team=`,
 * `?new=1` and `?import=1`; the site is the top bar's.
 */
export default function PeopleEmployeesPage() {
  return (
    <Suspense>
      <PeoplePage />
    </Suspense>
  )
}
