import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { QuoteRecord } from '../../../../../../../areas/sales/quotes/record/QuoteRecord'

export const generateMetadata = officeTitle('titles:office.sales.quote')

/** Sales › Quotes › a quote (SCR-035; `?tab=lines|price|terms|versions|approval`; the old `documents` opens Approval & sending, `activity` Lines with the thread — B-TH-257). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <QuoteRecord quoteId={decodeURIComponent(id)} />
    </Suspense>
  )
}
