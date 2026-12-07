import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ReportsPrint } from '../../../../../../../areas/sales/reports/print/ReportsPrint'

export const generateMetadata = officeTitle('titles:office.sales.salesReportsPrintView')

/** Sales › Reports › the print view (SCR-427, a new tab, design tab:print): `?from=`, `?to=`, `?by=`, `?split=`, `?backlog=` and the top bar's company. */
export default function SalesReportsPrintPage() {
  return (
    <Suspense>
      <ReportsPrint />
    </Suspense>
  )
}
