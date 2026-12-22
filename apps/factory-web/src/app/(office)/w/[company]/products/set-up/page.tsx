import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { SetUpPage } from '../../../../../../areas/products/set-up/SetUpPage'

export const generateMetadata = officeTitle('shell:nav.products.setUp')

/** Products › Product set-up (areas/products/nav.ts, product.styles.view): sizes, colours and logos, the customer's choices and the kinds of product on one page. */
export default function Page() {
  return (
    <Suspense>
      <SetUpPage />
    </Suspense>
  )
}
