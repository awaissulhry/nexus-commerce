import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { MatrixPrint } from '../../../../../../../areas/people/skills/print/MatrixPrint'

export const generateMetadata = officeTitle('titles:office.people.skillsMatrix')

/** People › Skills & training › Matrix print (a new tab: one A3 sheet for the line's notice board, its filters on top). */
export default function PeopleSkillsPrintPage() {
  return (
    <Suspense>
      <MatrixPrint />
    </Suspense>
  )
}
