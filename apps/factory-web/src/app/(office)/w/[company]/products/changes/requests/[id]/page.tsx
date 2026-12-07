import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { ChangeRecord } from '../../../../../../../../areas/products/changes/record/ChangeRecord'

export const generateMetadata = officeTitle('titles:office.products.changeRequest')

/** Products › Changes & versions › a change request (SCR-117-record; `?tab=change|impact|approvals`; the old `affected` opens Impact & affected, `activity` the thread — B-TH-262). */
export default async function ChangeRequestRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <ChangeRecord kind="request" id={decodeURIComponent(id)} />
    </Suspense>
  )
}
