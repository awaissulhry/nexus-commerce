import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { RepairRecord } from '../../../../../../../../areas/sales/returns/repair/RepairRecord'

export const generateMetadata = officeTitle('titles:office.sales.repair')

/** Sales › Returns & repairs › a repair or alteration (SCR-112; `?tab=intake|estimate|work|safety|return`; B-TH-259: an old `?tab=activity` opens the thread). */
export default async function RepairRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <RepairRecord repairId={decodeURIComponent(id)} />
    </Suspense>
  )
}
