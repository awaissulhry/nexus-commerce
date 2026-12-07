import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { OperationRecord } from '../../../../../../../areas/products/operations/record/OperationRecord'

export const generateMetadata = officeTitle('titles:office.products.operation')

/** Products › Libraries › Operations › an operation (SCR-049; `?tab=definition|minutes|whereused`). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <OperationRecord operationId={decodeURIComponent(id)} />
    </Suspense>
  )
}
