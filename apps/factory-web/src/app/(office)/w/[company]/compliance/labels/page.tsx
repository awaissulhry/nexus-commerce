import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { LabelsPage } from '../../../../../../areas/compliance/labels/LabelsPage'
import { PaperTabsOver } from '../../../../../../areas/compliance/_tabs/PaperTabs'

export const generateMetadata = officeTitle('shell:nav.compliance.labels')

/**
 * Compliance › Labels & marking (SCR-053; compliance.certificates.view): the PPE garment labels. `?view=` names a
 * saved filter; `?new=1` opens New label.
 */
export default function Page() {
  return (
    <Suspense>
      <PaperTabsOver on="labels" />
      <LabelsPage />
    </Suspense>
  )
}
