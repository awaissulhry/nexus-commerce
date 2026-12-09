import ShipmentsPage from './ShipmentsPage'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Outbound › Shipments (plan U2: its own address; the old `/fulfillment/outbound?tab=shipments` redirects here). */
export default function OutboundShipmentsPage() {
  return <ShipmentsPage />
}
