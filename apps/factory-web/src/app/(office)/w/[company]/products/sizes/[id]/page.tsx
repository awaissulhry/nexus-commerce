import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { ScaleRecord } from '../../../../../../../areas/products/sizes/record/ScaleRecord'

export const generateMetadata = officeTitle('titles:office.products.sizeScale')

/** Products › Libraries › Sizes & measurements › a size scale (SCR-049; `?tab=sizes|points|whereused`). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <ScaleRecord scaleId={decodeURIComponent(id)} />
    </Suspense>
  )
}
