import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { RequestsPage } from '../../../../../../areas/purchasing/requests/RequestsPage'

export const generateMetadata = officeTitle('shell:nav.purchasing.requests')

/**
 * Purchasing › Requests to buy (SCR-236; areas/purchasing/nav.ts, permission purchasing.view). The company layout above
 * loaded the session and draws the Office shell; the page is the client container (`?view=`, `?site=`, `?kind=`, `?q=`,
 * `?group=`, `?open=`).
 */
export default function PurchasingRequestsPage() {
  return (
    <Suspense>
      <RequestsPage />
    </Suspense>
  )
}
