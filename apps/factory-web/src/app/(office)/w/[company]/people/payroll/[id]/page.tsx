import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { PastExport } from '../../../../../../../areas/people/payroll/record/PastExport'

export const generateMetadata = officeTitle('titles:office.people.pastExport')

/** People › Payroll export › one file made for the labour consultant (SCR-159-record; ⌘-click a row of Exports for a new tab). */
export default async function PeoplePastExportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <PastExport exportId={id} />
    </Suspense>
  )
}
