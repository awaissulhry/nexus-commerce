import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ProfileRecord } from '../../../../../../../areas/sales/mtm/record/ProfileRecord'

export const generateMetadata = officeTitle('titles:office.sales.riderProfile')

/** Sales › Made-to-measure › a rider profile (SCR-036-record; `?tab=measurements|photos|fittings|proofs|orders` — the old `activity` opens Measurements with the thread, B-TH-258 —, `&do=` a row verb's dialog). */
export default async function RiderProfileRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <ProfileRecord profileId={decodeURIComponent(id)} />
    </Suspense>
  )
}
