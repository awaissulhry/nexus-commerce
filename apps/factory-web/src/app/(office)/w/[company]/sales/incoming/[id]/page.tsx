import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { InquiryRecord } from '../../../../../../../areas/sales/inquiries/record/InquiryRecord'

export const generateMetadata = officeTitle('titles:office.sales.request')

/**
 * Sales › Incoming › a request's full page (design tab:inquiries.full; `?tab=request|files|quote|activity`). B-TH-216: the page
 * moved with the rename; the old /sales/inquiries/<id> redirects here with its query (next.config.ts, shell/nav/renamed.ts).
 */
export default async function RequestRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <InquiryRecord inquiryId={decodeURIComponent(id)} />
    </Suspense>
  )
}
