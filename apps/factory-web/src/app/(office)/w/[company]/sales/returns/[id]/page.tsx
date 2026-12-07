import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { RmaRecord } from '../../../../../../../areas/sales/returns/record/RmaRecord'

export const generateMetadata = officeTitle('titles:office.sales.return')

/** Sales › Returns & repairs › a return (SCR-112; `?tab=lines|inspection|credit|shipments`, `?do=receive`; B-TH-259: an old `?tab=activity` opens the thread). */
export default async function ReturnRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <RmaRecord returnId={decodeURIComponent(id)} />
    </Suspense>
  )
}
