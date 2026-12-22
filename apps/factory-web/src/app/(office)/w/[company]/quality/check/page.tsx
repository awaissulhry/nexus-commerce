import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { QualityCheckPage } from '../../../../../../areas/quality/check/QualityCheckPage'

export const generateMetadata = officeTitle('shell:nav.quality.check')

/**
 * Quality › Quality check (areas/quality/nav.ts, quality.inspections.view): the suits that wait for their check or their release, the ones
 * sent back to be mended, and what was released. `?tab=notGood|released` opens a list, `?open=<basket>` picks a basket of Waiting.
 */
export default function QualityCheckRoute() {
  return (
    <Suspense>
      <QualityCheckPage />
    </Suspense>
  )
}
