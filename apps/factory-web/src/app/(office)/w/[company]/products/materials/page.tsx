import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { MaterialsPage } from '../../../../../../areas/products/materials/MaterialsPage'

export const generateMetadata = officeTitle('shell:nav.products.materials')

/**
 * Products › Materials & trims (SCR-047; areas/products/nav.ts, product.materials.view): leather, textiles, trims,
 * protectors and labels. The filters are in the address (`?view=&kind=&q=`); `?new=1` opens New material.
 */
export default function Page() {
  return (
    <Suspense>
      <MaterialsPage />
    </Suspense>
  )
}
