import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ReportsPrint } from '../../../../../../../areas/purchasing/reports/print/ReportsPrint'

export const generateMetadata = officeTitle('titles:office.purchasing.purchasingReportsPrintView')

/** Purchasing › Reports › the print view (SCR-372, a new tab, design tab:print): `?from=`, `?to=`, `?by=` and the top bar's site. */
export default function PurchasingReportsPrintPage() {
  return (
    <Suspense>
      <ReportsPrint />
    </Suspense>
  )
}
