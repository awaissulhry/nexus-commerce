import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { PaymentsPage } from '../../../../../../areas/finance/payments/list/PaymentsPage'

export const generateMetadata = officeTitle('shell:nav.finance.payments')

/**
 * Finance › Payments (SCR-082; permission payments.view): money received and where it is placed; Record payment
 * (`?new=1`, `&invoice=<id>` to place it on that invoice).
 */
export default function FinancePaymentsPage() {
  return (
    <Suspense>
      <PaymentsPage />
    </Suspense>
  )
}
