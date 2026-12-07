import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { ValuationPrint } from '../../../../../../../areas/finance/reports/print/ValuationPrint'

export const generateMetadata = officeTitle('titles:office.finance.stockValuation')

/** Finance › Reports › Stock valuation (print), opened in a new tab from Finance reports' ⋯; the print stylesheet hides the frame. */
export default function StockValuationPrintPage() {
  return (
    <Suspense>
      <ValuationPrint />
    </Suspense>
  )
}
