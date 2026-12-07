import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { WorkOrderRecord } from '../../../../../../../areas/production/work-orders/record/WorkOrderRecord'

export const generateMetadata = officeTitle('titles:office.production.workOrder')

/**
 * Production › a work order (SCR-070 … SCR-072; `?tab=overview|materials|cutting|operations|quality|labour`, B-TH-265: an old
 * `documents` or `activity` opens Overview, `activity` with the docked thread; F-PR-06: `cutting` is Cutting & bundles, an old
 * `bundles` opens it; `?at=<seq>` the bundles waiting at an operation). The company layout above loaded the session and the shell.
 */
export default async function ProductionWorkOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <WorkOrderRecord workOrderId={id} />
    </Suspense>
  )
}
