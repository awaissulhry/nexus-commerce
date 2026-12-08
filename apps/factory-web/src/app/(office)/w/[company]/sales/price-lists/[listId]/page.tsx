import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { PriceListRecord } from '../../../../../../../areas/sales/pricelists/record/PriceListRecord'

export const generateMetadata = officeTitle('titles:office.sales.priceList')

/** Sales › Price lists › a price list (SCR-106; `?tab=prices|breaks|customers|versions`, the old `activity` opens Prices with the thread — B-TH-258 —, `?version=<id>` on Prices). */
export default async function Page({ params }: { params: Promise<{ listId: string }> }) {
  const { listId } = await params
  return (
    <Suspense>
      <PriceListRecord listId={decodeURIComponent(listId)} />
    </Suspense>
  )
}
