import FbaHomeClient from './FbaHomeClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** The FBA home (Fulfillment › Outbound, visual pass P2 §A1): Shipments · Proposals · SKUs · Rules · Run log. */
export default function FbaHomePage() {
  return <FbaHomeClient />
}
