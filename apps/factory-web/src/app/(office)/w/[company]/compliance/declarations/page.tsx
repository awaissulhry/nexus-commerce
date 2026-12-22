import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { DeclarationsPage } from '../../../../../../areas/compliance/declarations/DeclarationsPage'
import { PaperTabsOver } from '../../../../../../areas/compliance/_tabs/PaperTabs'

export const generateMetadata = officeTitle('shell:nav.compliance.declarations')

/**
 * Compliance › Declarations & instructions (SCR-052; areas/compliance/nav.ts, permission compliance.certificates.view): every DoC
 * and user-information leaflet per style, language and revision, the language coverage, New declaration, Language check. The
 * client container reads `?kind=`, `?status=`, `?origin=`, `?language=`, `?q=`, `?gaps=`, `?new=`, `?style=`, `?newKind=`,
 * `?lang=`, `?check=`, `?unrecorded=`.
 */
export default function DeclarationsRoute() {
  return (
    <Suspense>
      <PaperTabsOver on="declarations" />
      <DeclarationsPage />
    </Suspense>
  )
}
