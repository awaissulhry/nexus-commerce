import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { PriceListPrint } from '../../../../../../../../areas/sales/pricelists/print/PriceListPrint'

export const generateMetadata = officeTitle('titles:office.sales.priceListPdf')

/** Sales › Price lists › a price list on paper or as a PDF (SCR-420, a new tab, design tab:pricelists.pdf): `?version=<id>`. */
export default async function Page({ params }: { params: Promise<{ listId: string }> }) {
  const { listId } = await params
  return (
    <Suspense>
      <PriceListPrint listId={decodeURIComponent(listId)} />
    </Suspense>
  )
}
