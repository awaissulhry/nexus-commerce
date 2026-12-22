import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { LotsPage } from '../../../../../../areas/compliance/tests/LotsPage'
import { PaperTabsOver } from '../../../../../../areas/compliance/_tabs/PaperTabs'

export const generateMetadata = officeTitle('shell:nav.compliance.tests')

/**
 * Compliance › Tests & substances (SCR-054; areas/compliance/nav.ts, quality.lots.view): the lots with their Cr VI
 * results and release. `?view=` names a saved filter; the API's own `?onHold=true` and `?status=` are read too.
 */
export default function LotsRoute() {
  return (
    <Suspense>
      <PaperTabsOver on="tests" />
      <LotsPage />
    </Suspense>
  )
}
