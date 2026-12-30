import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { FirstDayPage } from '../../../../../../../areas/finance/money/first-day/FirstDayPage'

export const generateMetadata = officeTitle('titles:office.finance.firstDay')

/** Finance › Came in › What was open on the first day: the old program's invoices that customers still pay. */
export default function FinanceFirstDayCustomersPage() {
  return (
    <Suspense>
      <FirstDayPage side="CUSTOMER" />
    </Suspense>
  )
}
