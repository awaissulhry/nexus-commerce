import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { MaterialRecord } from '../../../../../../../areas/products/materials/record/MaterialRecord'

export const generateMetadata = officeTitle('titles:office.products.material')

/** Products › Materials & trims › a material (SCR-048; `?tab=overview|colours|properties|suppliers|compliance|stock`). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <MaterialRecord materialId={decodeURIComponent(id)} />
    </Suspense>
  )
}
