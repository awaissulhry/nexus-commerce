import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { BadgeSheet } from '../../../../../../../areas/people/employees/badges/BadgeSheet'

export const generateMetadata = officeTitle('titles:office.people.badgeSheet')

/** People › Employees › Badge sheet (a new tab, `?ids=` the people: one badge face each, printed from the browser). */
export default function PeopleBadgeSheetPage() {
  return (
    <Suspense>
      <BadgeSheet />
    </Suspense>
  )
}
