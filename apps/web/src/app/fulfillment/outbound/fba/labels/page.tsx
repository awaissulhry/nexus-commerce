import FnskuLabelsClient from './FnskuLabelsClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** FNSKU labels (Fulfillment › Outbound › FBA shipments, plan U9; board O26): Amazon barcode labels for FBA units. */
export default function FnskuLabelsPage() {
  return <FnskuLabelsClient />
}
