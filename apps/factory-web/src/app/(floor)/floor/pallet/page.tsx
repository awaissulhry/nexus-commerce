import { PalletPage } from '../../../../floor/warehouse/pallet/PalletPage'
import { pageTitle } from '../../../../lib/i18n/page-title'

export const generateMetadata = pageTitle('floor-warehouse:pallet.title')

/** Visited once, a phone opens this page with no network for a day (floor/moves.ts). */
export const unstable_dynamicStaleTime = 86_400

/** `/floor/pallet?id=<transfer>` — a pallet between our plants: "It came" or "It left", one press. */
export default function FloorPalletPage() {
  return <PalletPage />
}
