import { officeTitle } from '../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { StylesPage } from '../../../../../../areas/products/styles/list/StylesPage'

export const generateMetadata = officeTitle('shell:nav.products.styles')

/**
 * Products › Styles (SCR-040; areas/products/nav.ts, permission product.styles.view). The company layout above loaded
 * the session and draws the Office shell; the page is the client container (filters in the address: `?view=&q=`,
 * `?new=1` opens New style).
 */
export default function Page() {
  return (
    <Suspense>
      <StylesPage />
    </Suspense>
  )
}
