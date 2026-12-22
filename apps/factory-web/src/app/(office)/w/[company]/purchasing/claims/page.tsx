import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { BuyingPageTabs } from '../../../../../../areas/purchasing/buying/PageTabs'
import { ClaimsPage } from '../../../../../../areas/purchasing/claims/list/ClaimsPage'

export const generateMetadata = officeTitle('shell:nav.purchasing.claims')

/**
 * Purchasing › Sourcing & claims › Returns & claims (SCR-131; areas/purchasing/nav.ts, permission purchasing.view). The
 * company layout above loaded the session and draws the Office shell; the page is the client container (`?view=`,
 * `?kind=`, `?receipt=`, `?lot=`, `?q=`, `?return=1`).
 */
export default function PurchasingClaimsPage() {
  return (
    <Suspense>
      <BuyingPageTabs on="bad" />
      <ClaimsPage />
    </Suspense>
  )
}
