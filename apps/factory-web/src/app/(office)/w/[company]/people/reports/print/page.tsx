import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ReportsPrint } from '../../../../../../../areas/people/reports/print/ReportsPrint'

export const generateMetadata = officeTitle('titles:office.people.peopleReport')

/** People › People reports › Report (a new tab, for paper or a PDF): the filters on top, groups only. */
export default function PeopleReportsPrintPage() {
  return (
    <Suspense>
      <ReportsPrint />
    </Suspense>
  )
}
