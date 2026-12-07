import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { DispatchPage } from '../../../../../../areas/production/dispatch/DispatchPage'

export const generateMetadata = officeTitle('shell:nav.production.dispatch')

/** Production › Dispatch (SCR-138): load against minutes, lanes by line and station, assign operators, move bundles. */
export default function ProductionDispatchPage() {
  return (
    <Suspense>
      <DispatchPage />
    </Suspense>
  )
}
