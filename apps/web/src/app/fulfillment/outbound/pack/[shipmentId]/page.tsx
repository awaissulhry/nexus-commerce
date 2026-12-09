import PackStation from '../../_pack/PackStation'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › Shipments › Pack (plan U4): scan every unit, weigh the box, Mark packed. Opened in context (the order, a
 * shipment, a pick-list row, Returns), never from the sub-sidebar. The screen lives in `../../_pack/` with its pure
 * model (`packModel.ts`, tested).
 */
export default async function PackPage({ params }: { params: Promise<{ shipmentId: string }> }) {
  const { shipmentId } = await params
  return <PackStation shipmentId={shipmentId} />
}
