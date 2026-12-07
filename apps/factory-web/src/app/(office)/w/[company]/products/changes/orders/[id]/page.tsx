import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { ChangeRecord } from '../../../../../../../../areas/products/changes/record/ChangeRecord'

export const generateMetadata = officeTitle('titles:office.products.changeOrder')

/** Products › Changes & versions › a change order (SCR-117-record; `?tab=change|impact|approvals|affected`; the old `activity` opens Change with the thread — B-TH-262). */
export default async function ChangeOrderRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <ChangeRecord kind="order" id={decodeURIComponent(id)} />
    </Suspense>
  )
}
