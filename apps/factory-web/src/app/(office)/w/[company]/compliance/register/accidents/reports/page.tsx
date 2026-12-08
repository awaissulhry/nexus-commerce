import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { ReportsPage } from '../../../../../../../../areas/compliance/register/accidents/reports/ReportsPage'

export const generateMetadata = officeTitle('titles:office.compliance.productSafetyReports')

/** Compliance › PPE register › product-safety reports (SCR-421, B-W2b-357; B-W2b-351's reports in the office). */
export default function SafetyReportsRoute() {
  return (
    <Suspense>
      <ReportsPage />
    </Suspense>
  )
}
