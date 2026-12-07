import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { NoticePdfWindow } from '../../../../../../../areas/compliance/register/depth/notice-pdf/NoticePdfWindow'

export const generateMetadata = officeTitle('titles:office.compliance.authorityNoticePdf')

/**
 * Compliance › PPE register › an authority notice as its PDF (SCR-329, B-W2b-271; a window page: WINDOW_PAGES; design
 * tab:rg-notice-pdf): `?notice=<id>&language=<code>`.
 */
export default function NoticePdfRoute() {
  return (
    <Suspense>
      <NoticePdfWindow />
    </Suspense>
  )
}
