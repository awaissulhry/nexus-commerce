import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { FirstDayPage } from '../../../../../../../areas/finance/money/first-day/FirstDayPage'

export const generateMetadata = officeTitle('titles:office.finance.firstDay')

/** Finance › Supplier invoices › What was open on the first day: the old program's invoices that we still pay. */
export default function FinanceFirstDaySuppliersPage() {
  return (
    <Suspense>
      <FirstDayPage side="SUPPLIER" />
    </Suspense>
  )
}
