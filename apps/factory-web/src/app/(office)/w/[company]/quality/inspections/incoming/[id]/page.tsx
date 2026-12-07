import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { IncomingRecord } from '../../../../../../../../areas/quality/inspections/incoming/IncomingRecord'

export const generateMetadata = officeTitle('titles:office.quality.incomingInspection')

/** Quality › Inspections › an incoming inspection (SCR-076-incoming; `?tab=units|decision`). B-W2b-127. */
export default async function IncomingInspectionRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <IncomingRecord inspectionId={decodeURIComponent(id)} />
    </Suspense>
  )
}
