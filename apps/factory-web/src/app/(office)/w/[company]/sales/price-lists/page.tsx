import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { PriceListsPage } from '../../../../../../areas/sales/pricelists/list/PriceListsPage'

export const generateMetadata = officeTitle('shell:nav.sales.pricelists')

/**
 * Sales › Pricing › Price lists & contracts (SCR-106; areas/sales/nav.ts, permission pricelists.view). The company layout
 * above loaded the session and draws the Office shell; the page is the client container (filters in the address:
 * `?rows=&soon=&kind=&q=`, `?new=1` opens New price list).
 */
export default function Page() {
  return (
    <Suspense>
      <PriceListsPage />
    </Suspense>
  )
}
