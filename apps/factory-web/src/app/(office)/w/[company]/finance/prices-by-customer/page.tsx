import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { PricesByCustomerPage } from '../../../../../../areas/finance/prices-by-customer/PricesByCustomerPage'

export const generateMetadata = officeTitle('shell:nav.finance.pricesByCustomer')

/**
 * Finance › Prices by customer (owr-s4-4, S4 web A; areas/finance/nav.ts row `finance-prices-by-customer`, permission pricelists.view AND
 * the price grain — the row's `alsoNeeds`, BASE owr-b-2): every customer's lines, "the customer's price vs ours", with the KPI tiles and
 * the tabs (`?tab=`). The page is the client container (areas/finance/prices-by-customer), which reads through the API. Its address is in
 * OFFICE_PAGES (shell/nav/office-nav.ts), flipped in the same PR (lead 68's nav flip rule).
 */
export default function FinancePricesByCustomerPage() {
  return (
    <Suspense>
      <PricesByCustomerPage />
    </Suspense>
  )
}
