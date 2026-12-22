import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { CertificatesPage } from '../../../../../../areas/compliance/certificates/CertificatesPage'
import { PaperTabsOver } from '../../../../../../areas/compliance/_tabs/PaperTabs'

export const generateMetadata = officeTitle('shell:nav.compliance.certificates')

/**
 * Compliance › Certificates (SCR-050; compliance.certificates.view): the EN 17092 garment and EN 1621 protector
 * certificates with their coverage and validity. `?view=` names a saved filter; `?new=1` opens Add certificate.
 */
export default function Page() {
  return (
    <Suspense>
      <PaperTabsOver on="certificates" />
      <CertificatesPage />
    </Suspense>
  )
}
