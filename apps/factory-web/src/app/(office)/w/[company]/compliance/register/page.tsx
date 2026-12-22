import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { RegisterPage } from '../../../../../../areas/compliance/register/RegisterPage'
import { PaperTabsOver } from '../../../../../../areas/compliance/_tabs/PaperTabs'

export const generateMetadata = officeTitle('shell:nav.compliance.register')

/**
 * Compliance › PPE register & recalls (SCR-113; areas/compliance/nav.ts, compliance.register.view). `?view=` names a
 * saved filter (the API's own `?status=`, `?kind=`, `?risk=` are read too); `?new=1` opens New entry.
 */
export default function RegisterRoute() {
  return (
    <Suspense>
      <PaperTabsOver on="register" />
      <RegisterPage />
    </Suspense>
  )
}
