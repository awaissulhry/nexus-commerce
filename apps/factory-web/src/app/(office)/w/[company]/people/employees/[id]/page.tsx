import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { EmployeeRecord } from '../../../../../../../areas/people/employees/record/EmployeeRecord'

export const generateMetadata = officeTitle('titles:office.people.employee')

/** People › an employee (SCR-085; `?tab=profile|job|documents|activity`). The company layout above loaded the shell. */
export default async function PeopleEmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <EmployeeRecord employeeId={id} />
    </Suspense>
  )
}
