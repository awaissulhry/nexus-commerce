import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { OperationsPage } from '../../../../../../areas/products/operations/OperationsPage'

export const generateMetadata = officeTitle('shell:nav.products.operations')

/**
 * Products › Libraries › Operations (SCR-049; product.routing.view): the operation library with standard minutes.
 * The filters are in the address (`?view=&kind=&q=`); `?new=1` opens New operation.
 */
export default function Page() {
  return (
    <Suspense>
      <OperationsPage />
    </Suspense>
  )
}
