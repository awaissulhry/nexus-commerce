import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { ChangesPage } from '../../../../../../areas/products/changes/ChangesPage'

export const generateMetadata = officeTitle('shell:nav.products.changes')

/**
 * Products › Development › Changes & versions (SCR-117; areas/products/nav.ts, product.changes.view). The company layout
 * above loaded the session and draws the Office shell; the page is the client container. `?view=released`, `?tile=`,
 * `?kind=`, `?style=`, `?q=`, New change request `?new=1`, New change order `?newOrder=1&style=&request=`, Approve change
 * `?decide=<kind>:<id>`.
 */
export default function ChangesRoute() {
  return (
    <Suspense>
      <ChangesPage />
    </Suspense>
  )
}
