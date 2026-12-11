import PackStation from '../../_pack/PackStation'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › Pack › <order no.> (ov2/pack-station; boards O15PackStation, O16SplitMeasureCustoms): scan every unit,
 * weigh the box, Pack + print label (or Mark packed only). Opened from Pack home (a scan or a row's Pack). The screen
 * lives in `../../_pack/` with its pure model (`packModel.ts`, tested).
 */
export default async function PackPage({ params }: { params: Promise<{ shipmentId: string }> }) {
  const { shipmentId } = await params
  return <PackStation shipmentId={shipmentId} />
}
