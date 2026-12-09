import PickListScreen from '../_pick/PickListScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/**
 * Outbound › Pick lists (plan U4): one walk list of every shipment still to pick, in bin order. The screen lives in
 * `../_pick/` with its pure model (`pickModel.ts`, tested).
 */
export default function PickListPage() {
  return <PickListScreen />
}
