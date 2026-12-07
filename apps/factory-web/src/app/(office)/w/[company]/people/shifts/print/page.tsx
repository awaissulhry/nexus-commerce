import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { RosterPrint } from '../../../../../../../areas/people/shifts/print/RosterPrint'

export const generateMetadata = officeTitle('titles:office.people.roster')

/** People › Shifts › Roster (a new tab: a page per line for the notice board, printed or saved as a PDF from the browser). */
export default function PeopleRosterPrintPage() {
  return (
    <Suspense>
      <RosterPrint />
    </Suspense>
  )
}
