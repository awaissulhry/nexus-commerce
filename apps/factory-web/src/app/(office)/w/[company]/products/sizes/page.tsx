import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { SizesPage } from '../../../../../../areas/products/sizes/SizesPage'

export const generateMetadata = officeTitle('shell:nav.products.sizes')

/**
 * Products › Libraries › Sizes & measurements (SCR-049; product.styles.view): the size scales and their sizes' body
 * measures. `?q=&view=` in the address; `?new=1` opens New size scale.
 */
export default function Page() {
  return (
    <Suspense>
      <SizesPage />
    </Suspense>
  )
}
