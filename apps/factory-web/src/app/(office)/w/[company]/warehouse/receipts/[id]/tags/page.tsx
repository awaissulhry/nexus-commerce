import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { HideTags } from '../../../../../../../../areas/warehouse/stock-now/tags/HideTags'

export const generateMetadata = officeTitle('titles:office.warehouse.hideTags')

/** Stock › Deliveries › a delivery's hides: one label each on paper, for a plant without a label printer (printed from the browser). */
export default async function HideTagsPage({ params }: { params: Promise<{ id: string }> }) {
  return <HideTags receiptId={(await params).id} />
}
