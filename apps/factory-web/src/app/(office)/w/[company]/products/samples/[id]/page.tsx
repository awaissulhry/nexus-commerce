import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { SampleRecord } from '../../../../../../../areas/products/samples/record/SampleRecord'

export const generateMetadata = officeTitle('titles:office.products.sampleRound')

/** Products › Samples & prototypes › a round (SCR-110-record; `?tab=request|sample|fit|approval|shipments`; the old `activity` (and `&panel=approvals`) opens the thread — B-TH-262). */
export default async function SampleRoundRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <SampleRecord roundId={decodeURIComponent(id)} />
    </Suspense>
  )
}
