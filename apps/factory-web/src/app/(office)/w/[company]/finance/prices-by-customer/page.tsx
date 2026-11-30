import type { Metadata } from 'next'
import { Suspense } from 'react'
import { PricesByCustomerPage } from '../../../../../../areas/finance/prices-by-customer/PricesByCustomerPage'

export const metadata: Metadata = { title: 'Prices by customer · Nexus Factory' }

/**
 * Finance › Prices by customer (owr-s4-4, S4 web A; areas/finance/nav.ts row `finance-prices-by-customer`, permission pricelists.view AND
 * the price grain — the row's `alsoNeeds`, BASE owr-b-2): every customer's lines, "the customer's price vs ours", with the KPI tiles and
 * the tabs (`?tab=`). The page is the client container (areas/finance/prices-by-customer), which reads through the API. Its address joins
 * OFFICE_PAGES in the S4 lead's later flip PR (shell/nav/office-nav.ts: DECLARED_PAGES → OFFICE_PAGES), so until then no row shows it.
 */
export default function FinancePricesByCustomerPage() {
  return (
    <Suspense>
      <PricesByCustomerPage />
    </Suspense>
  )
}
