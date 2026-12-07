import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ReportsPrint } from '../../../../../../../areas/compliance/reports/print/ReportsPrint'

export const generateMetadata = officeTitle('titles:office.compliance.annualComplianceReview')

/** Compliance › Reports › Annual compliance review (PDF) (SCR-307, a new tab, design tab:cr-pdf): `?year=`, `?brand=`. */
export default function ComplianceReviewPrintPage() {
  return (
    <Suspense>
      <ReportsPrint />
    </Suspense>
  )
}
