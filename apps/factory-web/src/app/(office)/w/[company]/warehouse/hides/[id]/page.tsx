import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { HideRecord } from '../../../../../../../areas/warehouse/hides/record/HideRecord'

export const generateMetadata = officeTitle('titles:office.warehouse.hide')

/** Warehouse › a hide (SCR-200-record; `?tab=overview|cuts|moves`). The company layout above loaded the session and shell. */
export default async function WarehouseHidePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <HideRecord hideId={id} />
    </Suspense>
  )
}
