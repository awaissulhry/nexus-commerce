import { officeTitle } from '../../../../../../shell/office/page-title'
import { AgreedPricesPage } from '../../../../../../areas/finance/agreed-prices/AgreedPricesPage'

export const generateMetadata = officeTitle('shell:nav.finance.agreedPrices')

/**
 * Finance › Agreed prices (owr-s4-3, S4 web A; areas/finance/nav.ts row `finance-agreed-prices`, permission pricelists.view AND the price
 * grain — the row's `alsoNeeds`, BASE owr-b-2): one price per product, leather and year, for each quantity step, one card per customer.
 * The page is the client container (areas/finance/agreed-prices), which reads through the API. Its address joins OFFICE_PAGES at this
 * PR's land (shell/nav/office-nav.ts: DECLARED_PAGES → OFFICE_PAGES, one line, lead 68), so until then no row shows it.
 */
export default function FinanceAgreedPricesPage() {
  return <AgreedPricesPage />
}
