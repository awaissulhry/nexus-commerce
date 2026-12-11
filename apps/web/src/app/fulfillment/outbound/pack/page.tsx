import PackHome from '../_pack/PackHome'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › Pack (ov2/pack-home; boards O15aPackHome, O15aPackHomePhone): one scan box, the parcels picked and waiting
 * to pack, the Problem shelf. A row's Pack (or a scan) opens the station at `pack/<shipmentId>`. The screen lives in
 * `../_pack/` with its pure model (`packHomeModel.ts`, tested).
 */
export default function PackHomePage() {
  return <PackHome />
}
