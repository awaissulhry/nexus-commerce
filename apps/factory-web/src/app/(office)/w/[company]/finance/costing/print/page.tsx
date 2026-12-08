import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { CostingPrint } from '../../../../../../../areas/finance/costing/print/CostingPrint'

export const generateMetadata = officeTitle('titles:office.finance.varianceReport')

/** Finance › Costing › Variance report (print), opened in a new tab from Standard vs actual's ⋯; the print stylesheet hides the frame. */
export default function VarianceReportPrintPage() {
  return (
    <Suspense>
      <CostingPrint />
    </Suspense>
  )
}
