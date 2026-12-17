import { Suspense } from 'react'
import { HistoryPage } from '../../../../../../areas/production/history/HistoryPage'
import { officeTitle } from '../../../../../../shell/office/page-title'

export const generateMetadata = officeTitle('shell:nav.production.history')

/** Production › Who had what (S5 N26; areas/production/nav.ts, permission production.dispatch.view): the history of who had which basket. */
export default function ProductionHistoryPage() {
  return (
    <Suspense>
      <HistoryPage />
    </Suspense>
  )
}
