import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { LabelPdfWindow } from '../../../../../../../areas/sales/returns/record/return-label/window/LabelPdfWindow'

export const generateMetadata = officeTitle('titles:office.sales.returnLabelPdf')

/** The Return label PDF window (SCR-112-label-pdf, a window page: WINDOW_PAGES; B-W2b-398): `?return=<id>&label=<id>`. */
export default function ReturnLabelPdfRoute() {
  return (
    <Suspense>
      <LabelPdfWindow />
    </Suspense>
  )
}
