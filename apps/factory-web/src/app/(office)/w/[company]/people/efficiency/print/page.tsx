import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { EfficiencyPrint } from '../../../../../../../areas/people/efficiency/print/EfficiencyPrint'

export const generateMetadata = officeTitle('titles:office.people.lineReport')

/** People › Efficiency › Line report (a new tab, for paper): line level only. */
export default function PeopleEfficiencyPrintPage() {
  return (
    <Suspense>
      <EfficiencyPrint />
    </Suspense>
  )
}
