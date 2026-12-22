import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { StatusPage } from '../../../../../../areas/compliance/status/StatusPage'
import { PaperTabsOver } from '../../../../../../areas/compliance/_tabs/PaperTabs'

export const generateMetadata = officeTitle('shell:nav.compliance.status')

/**
 * Compliance › Status board (SCR-119; areas/compliance/nav.ts, permission compliance.certificates.view): readiness tiles, needs
 * action, the style × market matrix with each cell's checklist, gate refusals with the override, what expires next. The client
 * container reads `?markets=`, `?brand=`, `?gap=`, `?status=`, `?q=`, `?gate=`, `?feed=`, `?days=`.
 */
export default function ComplianceStatusPage() {
  return (
    <Suspense>
      <PaperTabsOver on={null} />
      <StatusPage />
    </Suspense>
  )
}
